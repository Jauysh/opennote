import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  handleRequest,
  runDailyAlerts,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type WorkerEnv,
} from '../license-server/src/index';
import { verifyLicenseKey } from '../src/licensing/license';

interface StoredLicense {
  id: string;
  org: string;
  tier: string;
  max_boards: number;
  issued_at: string;
  expires_at: string | null;
  offline_only: number;
  revoked: number;
  revoke_reason: string | null;
  buyer_email: string | null;
  order_ref: string | null;
  token: string;
  created_at: string;
}

interface StoredActivation {
  license_id: string;
  board_hash: string;
  app_version: string | null;
  first_seen_at: number;
  last_seen_at: number;
}

function createMemoryD1(): D1DatabaseLike {
  const licenses = new Map<string, StoredLicense>();
  const activations = new Map<string, StoredActivation>();
  const alertLog = new Set<string>();
  const leads = new Map<
    string,
    {
      id: string;
      org: string;
      tier: string;
      boards: number;
      contact: string;
      payment_method: string;
      notes: string | null;
      country: string;
      created_at: string;
    }
  >();
  const siteEvents = new Map<
    string,
    { day: string; event: string; ref: string; country: string; count: number }
  >();

  return {
    prepare(rawQuery: string): D1PreparedStatementLike {
      const q = rawQuery.replace(/\s+/g, ' ').trim();
      let bound: unknown[] = [];
      const stmt: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          bound = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (q === 'SELECT * FROM licenses WHERE id = ?') {
            const row = licenses.get(String(bound[0]));
            return (row ? { ...row } : null) as T | null;
          }
          if (q === 'SELECT id, token FROM licenses WHERE order_ref = ?') {
            const ref = String(bound[0]);
            for (const row of licenses.values()) {
              if (row.order_ref === ref) {
                return { id: row.id, token: row.token } as T;
              }
            }
            return null;
          }
          if (q.startsWith('SELECT COUNT(*) as cnt FROM board_activations')) {
            const licenseId = String(bound[0]);
            const cutoff = Number(bound[1]);
            let cnt = 0;
            for (const act of activations.values()) {
              if (act.license_id === licenseId && act.last_seen_at >= cutoff) {
                cnt += 1;
              }
            }
            return { cnt } as T;
          }
          if (q === 'SELECT 1 as ok FROM alert_log WHERE license_id = ? AND alert_key = ?') {
            const key = `${String(bound[0])}:${String(bound[1])}`;
            return (alertLog.has(key) ? { ok: 1 } : null) as T | null;
          }
          throw new Error(`Unhandled D1 first() query: ${q}`);
        },
        async all<T = Record<string, unknown>>() {
          if (q === 'SELECT * FROM licenses WHERE id = ?') {
            const row = licenses.get(String(bound[0]));
            return { results: (row ? [{ ...row }] : []) as T[] };
          }
          if (q === 'SELECT * FROM licenses WHERE revoked = 0') {
            const rows = Array.from(licenses.values())
              .filter((r) => r.revoked === 0)
              .map((r) => ({ ...r }));
            return { results: rows as T[] };
          }
          if (q.startsWith('SELECT * FROM licenses ORDER BY created_at DESC LIMIT 15')) {
            const rows = Array.from(licenses.values())
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .slice(0, 15)
              .map((r) => ({ ...r }));
            return { results: rows as T[] };
          }
          if (q === 'SELECT * FROM leads ORDER BY created_at DESC LIMIT 15') {
            const rows = Array.from(leads.values())
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .slice(0, 15)
              .map((r) => ({ ...r }));
            return { results: rows as T[] };
          }
          if (q === 'SELECT event, ref, country, count FROM site_events WHERE day >= ?') {
            const since = String(bound[0]);
            const rows = Array.from(siteEvents.values())
              .filter((e) => e.day >= since)
              .map((e) => ({ event: e.event, ref: e.ref, country: e.country, count: e.count }));
            return { results: rows as T[] };
          }
          if (
            q ===
            'SELECT license_id, COUNT(*) as cnt FROM board_activations WHERE last_seen_at >= ? GROUP BY license_id'
          ) {
            const cutoff = Number(bound[0]);
            const counts = new Map<string, number>();
            for (const act of activations.values()) {
              if (act.last_seen_at >= cutoff) {
                counts.set(act.license_id, (counts.get(act.license_id) || 0) + 1);
              }
            }
            const rows = Array.from(counts.entries()).map(([license_id, cnt]) => ({
              license_id,
              cnt,
            }));
            return { results: rows as T[] };
          }
          throw new Error(`Unhandled D1 all() query: ${q}`);
        },
        async run() {
          if (q.startsWith('INSERT INTO site_events')) {
            const day = String(bound[0]);
            const event = String(bound[1]);
            const ref = String(bound[2]);
            const country = String(bound[3]);
            const key = `${day}|${event}|${ref}|${country}`;
            const prev = siteEvents.get(key);
            siteEvents.set(key, {
              day,
              event,
              ref,
              country,
              count: (prev?.count || 0) + 1,
            });
            return { success: true };
          }
          if (q === 'INSERT INTO alert_log (license_id, alert_key, sent_at) VALUES (?, ?, ?)') {
            alertLog.add(`${String(bound[0])}:${String(bound[1])}`);
            return { success: true };
          }
          if (q.startsWith('INSERT INTO leads')) {
            const row = {
              id: String(bound[0]),
              org: String(bound[1]),
              tier: String(bound[2]),
              boards: Number(bound[3]),
              contact: String(bound[4]),
              payment_method: String(bound[5]),
              notes: bound[6] === null ? null : String(bound[6]),
              country: String(bound[7]),
              created_at: String(bound[8]),
            };
            leads.set(row.id, row);
            return { success: true };
          }
          if (q.startsWith('INSERT INTO licenses')) {
            const isManual = q.includes('NULL, NULL');
            const row: StoredLicense = isManual
              ? {
                  id: String(bound[0]),
                  org: String(bound[1]),
                  tier: String(bound[2]),
                  max_boards: Number(bound[3]),
                  issued_at: String(bound[4]),
                  expires_at: bound[5] === null ? null : String(bound[5]),
                  offline_only: Number(bound[6]),
                  revoked: 0,
                  revoke_reason: null,
                  buyer_email: null,
                  order_ref: null,
                  token: String(bound[7]),
                  created_at: String(bound[8]),
                }
              : {
                  id: String(bound[0]),
                  org: String(bound[1]),
                  tier: String(bound[2]),
                  max_boards: Number(bound[3]),
                  issued_at: String(bound[4]),
                  expires_at: bound[5] === null ? null : String(bound[5]),
                  offline_only: Number(bound[6]),
                  revoked: 0,
                  revoke_reason: null,
                  buyer_email: bound[7] === null ? null : String(bound[7]),
                  order_ref: bound[8] === null ? null : String(bound[8]),
                  token: String(bound[9]),
                  created_at: String(bound[10]),
                };
            licenses.set(row.id, row);
            return { success: true };
          }
          if (q.startsWith('INSERT INTO board_activations')) {
            const license_id = String(bound[0]);
            const board_hash = String(bound[1]);
            const app_version = bound[2] === null ? null : String(bound[2]);
            const first_seen_at = Number(bound[3]);
            const last_seen_at = Number(bound[4]);
            const key = `${license_id}:${board_hash}`;
            const prev = activations.get(key);
            activations.set(key, {
              license_id,
              board_hash,
              app_version,
              first_seen_at: prev ? prev.first_seen_at : first_seen_at,
              last_seen_at,
            });
            return { success: true };
          }
          if (q === 'UPDATE licenses SET revoked = 1, revoke_reason = ? WHERE id = ?') {
            const row = licenses.get(String(bound[1]));
            if (row) {
              row.revoked = 1;
              row.revoke_reason = String(bound[0]);
            }
            return { success: true };
          }
          if (q === 'UPDATE licenses SET revoked = 0, revoke_reason = NULL WHERE id = ?') {
            const row = licenses.get(String(bound[0]));
            if (row) {
              row.revoked = 0;
              row.revoke_reason = null;
            }
            return { success: true };
          }
          if (q === 'UPDATE licenses SET expires_at = ?, token = ?, revoked = 0 WHERE id = ?') {
            const row = licenses.get(String(bound[2]));
            if (row) {
              row.expires_at = bound[0] === null ? null : String(bound[0]);
              row.token = String(bound[1]);
              row.revoked = 0;
            }
            return { success: true };
          }
          throw new Error(`Unhandled D1 run() query: ${q}`);
        },
      };
      return stmt;
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

async function createTestWorkerEnv(): Promise<{
  env: WorkerEnv;
  publicJwk: JsonWebKey;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await globalThis.crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${bytesToBase64(pkcs8)}\n-----END PRIVATE KEY-----`;
  const fullJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicJwk: JsonWebKey = {
    kty: fullJwk.kty,
    crv: fullJwk.crv,
    x: fullJwk.x,
    y: fullJwk.y,
  };

  return {
    publicJwk,
    env: {
      DB: createMemoryD1(),
      LICENSE_PRIVATE_PEM: pem,
      LICENSE_PUBLIC_JWK: JSON.stringify(publicJwk),
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
      TELEGRAM_ADMIN_CHAT_ID: '123456789',
      TELEGRAM_WEBHOOK_SECRET: 'super-secret-path',
      LEMONSQUEEZY_WEBHOOK_SECRET: 'ls-secret-123',
      PADDLE_WEBHOOK_SECRET: 'paddle-secret-456',
      POLAR_WEBHOOK_SECRET: 'polar_whs_test_secret_789',
      RESEND_API_KEY: 're_test_key',
      RESEND_FROM_EMAIL: 'licensing@example.org',
    },
  };
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('Cloudflare Worker License Server (Heartbeat, Telegram Bot & Payment Webhooks)', () => {
  const NOW = Date.parse('2026-12-22T12:00:00Z');

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('responds to GET /health with 200 ok', async () => {
    const { env } = await createTestWorkerEnv();
    const res = await handleRequest(new Request('https://license.example.workers.dev/health'), env, NOW);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: 'opennote-license-server' });
  });

  it('secures Telegram admin bot, issues verifiable keys, tracks boards, and enforces revocation', async () => {
    const { env, publicJwk } = await createTestWorkerEnv();
    const sentMessages: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        sentMessages.push({
          url: String(input),
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const makeTgReq = (secret: string, fromId: string, text: string) =>
      new Request(`https://license.example.workers.dev/telegram/${secret}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { chat: { id: fromId }, from: { id: fromId }, text },
        }),
      });

    // Reject wrong secret and wrong sender
    expect(
      (await handleRequest(makeTgReq('wrong-secret', '123456789', '/stats'), env, NOW)).status,
    ).toBe(403);
    expect(
      (await handleRequest(makeTgReq('super-secret-path', '999999', '/stats'), env, NOW)).status,
    ).toBe(403);

    // Issue a 2-board commercial license
    const issueRes = await handleRequest(
      makeTgReq('super-secret-path', '123456789', '/issue "Bilim School" school 2 2027-12-22'),
      env,
      NOW,
    );
    expect(issueRes.status).toBe(200);
    const issued = (await issueRes.json()) as { ok: boolean; id: string; token: string };
    expect(issued.ok).toBe(true);
    expect(issued.token.startsWith('ON1.')).toBe(true);

    // Verify cross-compatibility with OpenNote client verifyLicenseKey()
    const verified = await verifyLicenseKey(issued.token, publicJwk);
    expect(verified).toMatchObject({
      id: issued.id,
      org: 'Bilim School',
      tier: 'school',
      maxBoards: 2,
      expiresAt: '2027-12-22',
    });

    // Issue an offline-only lifetime key
    const offlineRes = await handleRequest(
      makeTgReq('super-secret-path', '123456789', '/issue "Airgapped Campus" network 0 lifetime offline'),
      env,
      NOW,
    );
    const offlineIssued = (await offlineRes.json()) as { ok: boolean; id: string; token: string };
    const verifiedOffline = await verifyLicenseKey(offlineIssued.token, publicJwk);
    expect(verifiedOffline?.expiresAt).toBeNull();
    expect(verifiedOffline?.offlineOnly).toBe(true);

    // Heartbeat rejects tampered token
    const badHb = await handleRequest(
      new Request('https://license.example.workers.dev/api/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: 'ON1.invalid.sig',
          boardHash: 'a'.repeat(64),
          appVersion: '1.2.0',
        }),
      }),
      env,
      NOW,
    );
    expect(badHb.status).toBe(401);

    const postHeartbeat = async (boardHash: string) => {
      const r = await handleRequest(
        new Request('https://license.example.workers.dev/api/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: issued.token, boardHash, appVersion: '1.2.0' }),
        }),
        env,
        NOW,
      );
      expect(r.status).toBe(200);
      return (await r.json()) as {
        status: string;
        activeBoards: number;
        maxBoards: number;
        reason: string | null;
      };
    };

    // Board 1, duplicate Board 1, Board 2 -> ok; Board 3 -> over_limit
    expect(await postHeartbeat('1'.repeat(64))).toMatchObject({
      status: 'ok',
      activeBoards: 1,
      maxBoards: 2,
    });
    expect(await postHeartbeat('1'.repeat(64))).toMatchObject({
      status: 'ok',
      activeBoards: 1,
      maxBoards: 2,
    });
    expect(await postHeartbeat('2'.repeat(64))).toMatchObject({
      status: 'ok',
      activeBoards: 2,
      maxBoards: 2,
    });
    expect(await postHeartbeat('3'.repeat(64))).toMatchObject({
      status: 'over_limit',
      activeBoards: 3,
      maxBoards: 2,
    });

    // /stats shows OVER LIMIT
    sentMessages.length = 0;
    await handleRequest(
      makeTgReq('super-secret-path', '123456789', `/stats ${issued.id}`),
      env,
      NOW,
    );
    expect(String(sentMessages[0]?.body.text)).toContain('3/2 boards');
    expect(String(sentMessages[0]?.body.text)).toContain('[OVER LIMIT]');

    // /revoke -> heartbeat returns revoked
    await handleRequest(
      makeTgReq('super-secret-path', '123456789', `/revoke ${issued.id} Key leaked`),
      env,
      NOW,
    );
    expect(await postHeartbeat('1'.repeat(64))).toMatchObject({
      status: 'revoked',
      reason: 'Key leaked',
    });

    // /unrevoke -> restored
    await handleRequest(
      makeTgReq('super-secret-path', '123456789', `/unrevoke ${issued.id}`),
      env,
      NOW,
    );
    expect((await postHeartbeat('1'.repeat(64))).status).toBe('over_limit');

    // /extend -> re-signs valid key with new expiry
    const extendRes = await handleRequest(
      makeTgReq('super-secret-path', '123456789', `/extend ${issued.id} 2028-12-31`),
      env,
      NOW,
    );
    const extended = (await extendRes.json()) as { ok: boolean; token: string };
    const verifiedExtended = await verifyLicenseKey(extended.token, publicJwk);
    expect(verifiedExtended?.expiresAt).toBe('2028-12-31');
  });

  it('verifies LemonSqueezy and Paddle webhooks, emails buyer, notifies Telegram, and deduplicates retries', async () => {
    const { env } = await createTestWorkerEnv();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      }),
    );

    // 1. LemonSqueezy invalid signature -> 401
    const lsPayload = JSON.stringify({
      meta: { event_name: 'order_created', custom_data: { org: 'Steppe Lyceum' } },
      data: {
        id: '9001',
        attributes: {
          user_email: 'it@steppe.edu',
          first_order_item: { product_name: 'OpenNote School Site' },
        },
      },
    });
    const badLs = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/lemonsqueezy', {
        method: 'POST',
        headers: { 'X-Signature': 'deadbeef' },
        body: lsPayload,
      }),
      env,
      NOW,
    );
    expect(badLs.status).toBe(401);

    // 2. LemonSqueezy valid signature -> issues key, sends email + Telegram alert
    const lsSig = await hmacHex('ls-secret-123', lsPayload);
    const okLs = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/lemonsqueezy', {
        method: 'POST',
        headers: { 'X-Signature': lsSig },
        body: lsPayload,
      }),
      env,
      NOW,
    );
    expect(okLs.status).toBe(200);
    const okLsBody = (await okLs.json()) as { ok: boolean; licenseId: string };
    expect(okLsBody.ok).toBe(true);
    expect(calls.some((c) => c.url.includes('api.resend.com/emails'))).toBe(true);
    expect(calls.some((c) => c.url.includes('api.telegram.org'))).toBe(true);

    // 3. LemonSqueezy duplicate retry -> idempotent
    const dupLs = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/lemonsqueezy', {
        method: 'POST',
        headers: { 'X-Signature': lsSig },
        body: lsPayload,
      }),
      env,
      NOW,
    );
    expect(await dupLs.json()).toEqual({
      ok: true,
      duplicate: true,
      licenseId: okLsBody.licenseId,
    });

    // 4. Paddle invalid & valid webhook
    const paddlePayload = JSON.stringify({
      event_type: 'transaction.completed',
      data: {
        id: 'txn_777',
        custom_data: { org: 'Alatau Network', tier: 'network', email: 'cto@alatau.edu' },
      },
    });
    const badPaddle = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/paddle', {
        method: 'POST',
        headers: { 'Paddle-Signature': 'ts=1700000000;h1=0000' },
        body: paddlePayload,
      }),
      env,
      NOW,
    );
    expect(badPaddle.status).toBe(401);

    const ts = '1766404800';
    const h1 = await hmacHex('paddle-secret-456', `${ts}:${paddlePayload}`);
    const okPaddle = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/paddle', {
        method: 'POST',
        headers: { 'Paddle-Signature': `ts=${ts};h1=${h1}` },
        body: paddlePayload,
      }),
      env,
      NOW,
    );
    expect(okPaddle.status).toBe(200);
    const paddleBody = (await okPaddle.json()) as { ok: boolean; licenseId: string };
    expect(paddleBody.ok).toBe(true);
    expect(paddleBody.licenseId).toMatch(/^LIC-2026-/);
  });

  it('tracks zero-cookie landing events, reports /metrics, and deduplicates daily Cron alerts', async () => {
    const { env } = await createTestWorkerEnv();
    const sentMessages: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('api.github.com/repos/Jauysh/opennote/releases')) {
          return new Response(
            JSON.stringify([
              {
                tag_name: 'v1.2.0',
                assets: [
                  { name: 'OpenNote-x64-setup.exe', download_count: 140 },
                  { name: 'OpenNote-x64.msi', download_count: 35 },
                ],
              },
              {
                tag_name: 'v1.1.0',
                assets: [{ name: 'OpenNote-x64-setup.exe', download_count: 200 }],
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('api.telegram.org')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as { text?: string };
          if (parsed.text) sentMessages.push(parsed.text);
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    // 1. CORS preflight & POST /api/event
    const optRes = await handleRequest(
      new Request('https://license.example.workers.dev/api/event', { method: 'OPTIONS' }),
      env,
      NOW,
    );
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const badEv = await handleRequest(
      new Request('https://license.example.workers.dev/api/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'invalid_event' }),
      }),
      env,
      NOW,
    );
    expect(badEv.status).toBe(400);

    for (const ev of [
      { event: 'pageview', ref: 'https://alternativeto.net/software/easinote/' },
      { event: 'pageview', ref: '' },
      { event: 'download_exe', ref: 'https://alternativeto.net/' },
      { event: 'pricing_click', ref: '' },
    ]) {
      const r = await handleRequest(
        new Request('https://license.example.workers.dev/api/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ev),
        }),
        env,
        NOW,
      );
      expect(r.status).toBe(200);
    }

    // 2. Issue two licenses: one expiring in 20 days (over limit), one expiring in 5 days
    const makeTgReq = (text: string) =>
      new Request('https://license.example.workers.dev/telegram/super-secret-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { chat: { id: '123456789' }, from: { id: '123456789' }, text },
        }),
      });

    const lic30 = (await (
      await handleRequest(makeTgReq('/issue "Soon30 School" school 1 2027-01-10'), env, NOW)
    ).json()) as { token: string; id: string };
    await handleRequest(makeTgReq('/issue "Urgent7 Network" network 100 2026-12-27'), env, NOW);

    // Activate 2 boards on 1-board school license -> over_limit
    for (const hash of ['a'.repeat(64), 'b'.repeat(64)]) {
      await handleRequest(
        new Request('https://license.example.workers.dev/api/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: lic30.token, boardHash: hash, appVersion: '1.2.0' }),
        }),
        env,
        NOW,
      );
    }

    // 3. Test /metrics command
    sentMessages.length = 0;
    const metricsRes = await handleRequest(makeTgReq('/metrics'), env, NOW);
    expect(metricsRes.status).toBe(200);
    expect(sentMessages[0]).toContain('375 total (v1.2.0: 175)');
    expect(sentMessages[0]).toContain('2 views | 1 EXE + 0 MSI (50.0%) | 1 pricing clicks');
    expect(sentMessages[0]).toContain('alternativeto.net(1)');
    expect(sentMessages[0]).toContain('Est. ARR: $1098/yr');
    expect(sentMessages[0]).toContain('Active Boards (45d): 2');

    // 4. Test daily Cron alerts & deduplication
    sentMessages.length = 0;
    const firstRun = await runDailyAlerts(env, NOW);
    expect(firstRun.alertsSent).toBe(3); // 30d + 7d + over_limit
    expect(sentMessages.some((m) => m.includes('30 күн қалды'))).toBe(true);
    expect(sentMessages.some((m) => m.includes('7 күн қалды'))).toBe(true);
    expect(sentMessages.some((m) => m.includes('Over-limit Upsell'))).toBe(true);

    // Repeat run on the same day -> 0 duplicate alerts!
    sentMessages.length = 0;
    const secondRun = await runDailyAlerts(env, NOW);
    expect(secondRun.alertsSent).toBe(0);
    expect(sentMessages.length).toBe(0);
  });

  it('accepts landing page license leads, filters honeypot spam, notifies Telegram with /issue command, and lists via /leads', async () => {
    const { env } = await createTestWorkerEnv();
    const sentMessages: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('api.telegram.org')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as { text?: string };
          if (parsed.text) sentMessages.push(parsed.text);
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    // 1. CORS preflight
    const opt = await handleRequest(
      new Request('https://license.example.workers.dev/api/lead', { method: 'OPTIONS' }),
      env,
      NOW,
    );
    expect(opt.status).toBe(204);
    expect(opt.headers.get('Access-Control-Allow-Origin')).toBe('*');

    // 2. Honeypot silently succeeds with 0 Telegram messages
    const spamRes = await handleRequest(
      new Request('https://license.example.workers.dev/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          org: 'Spam Bot',
          contact: 'spam@bot.io',
          website: 'https://spam.example',
        }),
      }),
      env,
      NOW,
    );
    expect(spamRes.status).toBe(200);
    expect(sentMessages.length).toBe(0);

    // 3. Invalid payload -> 400
    const badRes = await handleRequest(
      new Request('https://license.example.workers.dev/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ org: 'A', contact: 'x' }),
      }),
      env,
      NOW,
    );
    expect(badRes.status).toBe(400);

    // 4. Valid lead -> stored in D1 + Telegram notification with ready /issue command
    const okRes = await handleRequest(
      new Request('https://license.example.workers.dev/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          org: 'Bilim Lyceum #45',
          tier: 'school',
          boards: 40,
          contact: '+7 701 555 1234',
          paymentMethod: 'kaspi',
          notes: 'Need Kaspi Pay invoice',
        }),
      }),
      env,
      NOW,
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { ok: boolean; id: string };
    expect(okBody.ok).toBe(true);
    expect(okBody.id).toMatch(/^LEAD-2026-/);
    expect(sentMessages[0]).toContain('Bilim Lyceum #45');
    expect(sentMessages[0]).toContain('/issue "Bilim Lyceum #45" school 40 2027-12-22');

    // 5. /leads Telegram command lists the stored lead
    sentMessages.length = 0;
    const listRes = await handleRequest(
      new Request('https://license.example.workers.dev/telegram/super-secret-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: { chat: { id: '123456789' }, from: { id: '123456789' }, text: '/leads' },
        }),
      }),
      env,
      NOW,
    );
    expect(listRes.status).toBe(200);
    expect(sentMessages[0]).toContain(okBody.id);
    expect(sentMessages[0]).toContain('kaspi');
    expect(sentMessages[0]).toContain('+7 701 555 1234');
  });

  it('verifies Polar.sh Standard Webhooks (order.paid), issues ON1 key, and deduplicates retries', async () => {
    const { env, publicJwk } = await createTestWorkerEnv();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const signPolar = async (secret: string, id: string, ts: string, body: string) => {
      const key = await globalThis.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const buf = await globalThis.crypto.subtle.sign(
        'HMAC',
        key,
        new TextEncoder().encode(`${id}.${ts}.${body}`),
      );
      return `v1,${bytesToBase64(new Uint8Array(buf))}`;
    };

    const polarPayload = JSON.stringify({
      type: 'order.paid',
      data: {
        id: 'ord_polar_999',
        amount: 89900,
        billing_name: 'Nordic Schools Group',
        customer: { email: 'it@nordic.edu', name: 'Erik Lind' },
        product: { name: 'OpenNote Network / Enterprise' },
      },
    });
    const whId = 'msg_polar_001';
    const whTs = String(Math.floor(NOW / 1000));

    // 1. Bad signature -> 401
    const badSig = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': whId,
          'webhook-timestamp': whTs,
          'webhook-signature': 'v1,invalid==',
        },
        body: polarPayload,
      }),
      env,
      NOW,
    );
    expect(badSig.status).toBe(401);

    // 2. Stale timestamp (> 5 min old) -> 401
    const staleTs = String(Math.floor(NOW / 1000) - 600);
    const staleSig = await signPolar('polar_whs_test_secret_789', whId, staleTs, polarPayload);
    const staleRes = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': whId,
          'webhook-timestamp': staleTs,
          'webhook-signature': staleSig,
        },
        body: polarPayload,
      }),
      env,
      NOW,
    );
    expect(staleRes.status).toBe(401);

    // 3. Valid Polar signature -> issues verifiable ON1 key + email + Telegram alert
    const validSig = await signPolar('polar_whs_test_secret_789', whId, whTs, polarPayload);
    const okRes = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': whId,
          'webhook-timestamp': whTs,
          'webhook-signature': validSig,
        },
        body: polarPayload,
      }),
      env,
      NOW,
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { ok: boolean; licenseId: string };
    expect(okBody.ok).toBe(true);
    expect(calls.some((c) => c.url.includes('api.resend.com/emails'))).toBe(true);
    const tgCall = calls.find((c) => c.url.includes('api.telegram.org'));
    expect(String(tgCall?.body.text)).toContain('Polar Sale: Nordic Schools Group (network, 250 boards)');
    const tokenMatch = String(tgCall?.body.text).match(/ON1\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/);
    expect(tokenMatch).not.toBeNull();
    const verified = await verifyLicenseKey(tokenMatch![0], publicJwk);
    expect(verified?.org).toBe('Nordic Schools Group');
    expect(verified?.tier).toBe('network');
    expect(verified?.maxBoards).toBe(250);

    // 4. Duplicate retry -> idempotent
    const dupRes = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': whId,
          'webhook-timestamp': whTs,
          'webhook-signature': validSig,
        },
        body: polarPayload,
      }),
      env,
      NOW,
    );
    expect(await dupRes.json()).toEqual({
      ok: true,
      duplicate: true,
      licenseId: okBody.licenseId,
    });

    // 5. Unrelated product in a shared Polar org -> safely ignored without issuing OpenNote license
    const callsBefore = calls.length;
    const otherPayload = JSON.stringify({
      type: 'order.paid',
      data: {
        id: 'ord_other_555',
        amount: 1900,
        customer: { email: 'other@company.example', name: 'Other SaaS Client' },
        product: { name: 'Other SaaS Product PRO Monthly', description: 'Unrelated SaaS product' },
      },
    });
    const otherSig = await signPolar('polar_whs_test_secret_789', 'msg_other_001', whTs, otherPayload);
    const otherRes = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': 'msg_other_001',
          'webhook-timestamp': whTs,
          'webhook-signature': otherSig,
        },
        body: otherPayload,
      }),
      env,
      NOW,
    );
    expect(otherRes.status).toBe(200);
    expect(await otherRes.json()).toEqual({ ok: true, ignored: 'non_opennote_product' });
    expect(calls.length).toBe(callsBefore);
  });

  it('sends server-side Meta CAPI Lead and Purchase events with SHA-256 hashed contacts when configured', async () => {
    const { env } = await createTestWorkerEnv();
    env.META_PIXEL_ID = '123456789012345';
    env.META_CAPI_ACCESS_TOKEN = 'meta-capi-test-token';

    const metaCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('graph.facebook.com')) {
          metaCalls.push({
            url,
            body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    // 1. POST /api/lead with KZ 8-prefix phone -> Meta CAPI Lead with normalized 7... SHA-256 hash
    const leadRes = await handleRequest(
      new Request('https://license.example.workers.dev/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          org: 'Astana Lyceum',
          tier: 'school',
          boards: 45,
          contact: '8 (701) 555-12-34',
          paymentMethod: 'kaspi',
        }),
      }),
      env,
      NOW,
    );
    expect(leadRes.status).toBe(200);
    const leadBody = (await leadRes.json()) as { id: string };
    expect(metaCalls.length).toBe(1);
    const leadEv = (metaCalls[0].body.data as Array<Record<string, unknown>>)[0];
    expect(leadEv.event_name).toBe('Lead');
    expect(leadEv.event_id).toBe(leadBody.id);
    expect((leadEv.user_data as { ph?: string[] }).ph?.[0]).toMatch(/^[a-f0-9]{64}$/);
    expect((leadEv.custom_data as { value?: number; currency?: string }).value).toBe(199);

    // 2. POST /webhook/polar -> Meta CAPI Purchase with hashed buyer email & $899 value
    const polarPayload = JSON.stringify({
      type: 'order.paid',
      data: {
        id: 'ord_meta_capi_1',
        amount: 89900,
        customer: { email: 'CFO@School.EDU', name: 'CFO' },
        product: { name: 'OpenNote Network / Enterprise' },
      },
    });
    const whTs = String(Math.floor(NOW / 1000));
    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('polar_whs_test_secret_789'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sigBuf = await globalThis.crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`msg_mc_1.${whTs}.${polarPayload}`),
    );
    const polarRes = await handleRequest(
      new Request('https://license.example.workers.dev/webhook/polar', {
        method: 'POST',
        headers: {
          'webhook-id': 'msg_mc_1',
          'webhook-timestamp': whTs,
          'webhook-signature': `v1,${bytesToBase64(new Uint8Array(sigBuf))}`,
        },
        body: polarPayload,
      }),
      env,
      NOW,
    );
    expect(polarRes.status).toBe(200);
    expect(metaCalls.length).toBe(2);
    const purEv = (metaCalls[1].body.data as Array<Record<string, unknown>>)[0];
    expect(purEv.event_name).toBe('Purchase');
    expect(purEv.event_id).toBe('polar:ord_meta_capi_1');
    expect((purEv.user_data as { em?: string[] }).em?.[0]).toMatch(/^[a-f0-9]{64}$/);
    expect((purEv.custom_data as { value?: number; currency?: string }).value).toBe(899);
  });
});
