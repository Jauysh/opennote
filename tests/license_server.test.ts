import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  handleRequest,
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
          throw new Error(`Unhandled D1 first() query: ${q}`);
        },
        async all<T = Record<string, unknown>>() {
          if (q === 'SELECT * FROM licenses WHERE id = ?') {
            const row = licenses.get(String(bound[0]));
            return { results: (row ? [{ ...row }] : []) as T[] };
          }
          if (q.startsWith('SELECT * FROM licenses ORDER BY created_at DESC LIMIT 15')) {
            const rows = Array.from(licenses.values())
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .slice(0, 15)
              .map((r) => ({ ...r }));
            return { results: rows as T[] };
          }
          throw new Error(`Unhandled D1 all() query: ${q}`);
        },
        async run() {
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
});
