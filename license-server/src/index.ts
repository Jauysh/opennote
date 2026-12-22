import {
  constantTimeEqualStrings,
  signLicensePayload,
  verifyHmacSha256Hex,
  verifyLicenseToken,
  verifyPaddleSignature,
  type LicensePayload,
  type LicenseTier,
} from './crypto';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  LICENSE_PRIVATE_PEM: string;
  LICENSE_PUBLIC_JWK?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  LEMONSQUEEZY_WEBHOOK_SECRET?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export const OPENNOTE_PUBLIC_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: '-6OfFZcxPCrLP90ot1Iwh5s_ScPG2aBWZHo0FB3NmPw',
  y: 'o16fVPXwFwIMlYXjiuYIlh_KySHzEPq3NLIrwDxVLt0',
};

const ACTIVE_WINDOW_MS = 45 * 86_400_000;
const BOARD_HASH_RE = /^[a-f0-9]{16,128}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface LicenseRow {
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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function resolvePublicJwk(env: WorkerEnv): JsonWebKey {
  if (env.LICENSE_PUBLIC_JWK) {
    return JSON.parse(env.LICENSE_PUBLIC_JWK) as JsonWebKey;
  }
  return OPENNOTE_PUBLIC_JWK;
}

function generateLicenseId(nowMs: number): string {
  const year = new Date(nowMs).getUTCFullYear();
  const rand = new Uint8Array(3);
  globalThis.crypto.getRandomValues(rand);
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `LIC-${year}-${hex}`;
}

function addOneYearIso(nowMs: number): string {
  const d = new Date(nowMs);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

export function parseTelegramCommand(text: string): string[] {
  const args: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    args.push(m[1] ?? m[2] ?? m[3]);
  }
  return args;
}

async function sendTelegramMessage(
  env: WorkerEnv,
  chatId: string | number,
  text: string,
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  }).catch(() => undefined);
}

async function sendLicenseEmail(
  env: WorkerEnv,
  toEmail: string,
  payload: LicensePayload,
  token: string,
): Promise<void> {
  if (!env.RESEND_API_KEY || !toEmail) return;
  const from = env.RESEND_FROM_EMAIL || 'OpenNote Licensing <licensing@opennote.app>';
  const policyJson = JSON.stringify(
    {
      licenseKey: token,
      defaultLang: 'en',
      defaultTheme: 'chalk-green',
      disableAutoUpdate: false,
    },
    null,
    2,
  );
  const text = [
    `Thank you for purchasing OpenNote (${payload.tier.toUpperCase()})!`,
    ``,
    `Organization: ${payload.org}`,
    `License ID: ${payload.id}`,
    `Board Limit: ${payload.maxBoards === 0 ? 'Unlimited' : payload.maxBoards}`,
    `Valid Until: ${payload.expiresAt ?? 'Lifetime'}`,
    ``,
    `=== Signed License Key ===`,
    token,
    ``,
    `=== Mass Deployment (C:\\ProgramData\\OpenNote\\policy.json) ===`,
    policyJson,
  ].join('\n');

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [toEmail],
      subject: `Your OpenNote License Key (${payload.id})`,
      text,
    }),
  }).catch(() => undefined);
}

async function issueAndStoreLicense(
  env: WorkerEnv,
  opts: {
    id?: string;
    org: string;
    tier: LicenseTier;
    maxBoards: number;
    expiresAt: string | null;
    offlineOnly?: boolean;
    buyerEmail?: string | null;
    orderRef?: string | null;
  },
  nowMs: number,
): Promise<{ payload: LicensePayload; token: string }> {
  const payload: LicensePayload = {
    v: 1,
    id: opts.id || generateLicenseId(nowMs),
    org: opts.org.trim(),
    tier: opts.tier,
    maxBoards: opts.maxBoards,
    issuedAt: new Date(nowMs).toISOString().slice(0, 10),
    expiresAt: opts.expiresAt,
  };
  if (opts.offlineOnly) {
    payload.offlineOnly = true;
  }

  const token = await signLicensePayload(payload, env.LICENSE_PRIVATE_PEM);
  const createdAt = new Date(nowMs).toISOString();

  await env.DB.prepare(
    `INSERT INTO licenses (id, org, tier, max_boards, issued_at, expires_at, offline_only, revoked, buyer_email, order_ref, token, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  )
    .bind(
      payload.id,
      payload.org,
      payload.tier,
      payload.maxBoards,
      payload.issuedAt,
      payload.expiresAt,
      payload.offlineOnly ? 1 : 0,
      opts.buyerEmail ?? null,
      opts.orderRef ?? null,
      token,
      createdAt,
    )
    .run();

  return { payload, token };
}

function inferTierFromLabel(label: string): { tier: LicenseTier; maxBoards: number } {
  const low = label.toLowerCase();
  if (low.includes('oem')) return { tier: 'oem', maxBoards: 0 };
  if (low.includes('network') || low.includes('enterprise')) {
    return { tier: 'network', maxBoards: 250 };
  }
  return { tier: 'school', maxBoards: 50 };
}

async function handleHeartbeat(request: Request, env: WorkerEnv, nowMs: number): Promise<Response> {
  let body: { token?: string; boardHash?: string; appVersion?: string };
  try {
    body = (await request.json()) as { token?: string; boardHash?: string; appVersion?: string };
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const token = String(body.token || '').trim();
  const boardHash = String(body.boardHash || '').trim().toLowerCase();
  const appVersion = String(body.appVersion || '').trim().slice(0, 32);

  if (!token || !BOARD_HASH_RE.test(boardHash)) {
    return jsonResponse({ error: 'Missing or invalid token / boardHash' }, 400);
  }

  const payload = await verifyLicenseToken(token, resolvePublicJwk(env));
  if (!payload) {
    return jsonResponse({ error: 'Invalid license signature' }, 401);
  }

  let lic = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?')
    .bind(payload.id)
    .first<LicenseRow>();

  if (!lic) {
    const createdAt = new Date(nowMs).toISOString();
    await env.DB.prepare(
      `INSERT INTO licenses (id, org, tier, max_boards, issued_at, expires_at, offline_only, revoked, buyer_email, order_ref, token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`,
    )
      .bind(
        payload.id,
        payload.org,
        payload.tier,
        payload.maxBoards,
        payload.issuedAt,
        payload.expiresAt,
        payload.offlineOnly ? 1 : 0,
        token,
        createdAt,
      )
      .run();
    lic = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?')
      .bind(payload.id)
      .first<LicenseRow>();
  }

  await env.DB.prepare(
    `INSERT INTO board_activations (license_id, board_hash, app_version, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(license_id, board_hash) DO UPDATE SET
       app_version = excluded.app_version,
       last_seen_at = excluded.last_seen_at`,
  )
    .bind(payload.id, boardHash, appVersion || null, nowMs, nowMs)
    .run();

  const cutoff = nowMs - ACTIVE_WINDOW_MS;
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM board_activations WHERE license_id = ? AND last_seen_at >= ?',
  )
    .bind(payload.id, cutoff)
    .first<{ cnt: number }>();

  const activeBoards = Number(countRow?.cnt ?? 0);
  const maxBoards = lic ? Number(lic.max_boards) : payload.maxBoards;

  if (lic && lic.revoked === 1) {
    return jsonResponse({
      status: 'revoked',
      activeBoards,
      maxBoards,
      reason: lic.revoke_reason ?? null,
    });
  }

  if (maxBoards > 0 && activeBoards > maxBoards) {
    return jsonResponse({
      status: 'over_limit',
      activeBoards,
      maxBoards,
      reason: null,
    });
  }

  return jsonResponse({
    status: 'ok',
    activeBoards,
    maxBoards,
    reason: null,
  });
}

async function handleTelegram(
  request: Request,
  env: WorkerEnv,
  pathSecret: string,
  nowMs: number,
): Promise<Response> {
  if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_ADMIN_CHAT_ID) {
    return jsonResponse({ error: 'Telegram bot not configured' }, 503);
  }

  const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  const pathOk = pathSecret
    ? constantTimeEqualStrings(pathSecret, env.TELEGRAM_WEBHOOK_SECRET)
    : false;
  const headerOk = headerSecret
    ? constantTimeEqualStrings(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)
    : false;
  if (!pathOk && !headerOk) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  let update: {
    message?: {
      chat?: { id?: number | string };
      from?: { id?: number | string };
      text?: string;
    };
  };
  try {
    update = (await request.json()) as typeof update;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const msg = update.message;
  if (!msg?.text || !msg.from?.id || !msg.chat?.id) {
    return jsonResponse({ ok: true });
  }

  if (String(msg.from.id) !== String(env.TELEGRAM_ADMIN_CHAT_ID)) {
    return jsonResponse({ error: 'Unauthorized sender' }, 403);
  }

  const args = parseTelegramCommand(msg.text.trim());
  const cmd = (args[0] || '').toLowerCase().split('@')[0];
  const chatId = msg.chat.id;

  if (cmd === '/help' || cmd === '/start') {
    await sendTelegramMessage(
      env,
      chatId,
      [
        'OpenNote License Admin Bot:',
        '/issue "School Name" <school|network|oem> <boards> <YYYY-MM-DD|lifetime> [offline]',
        '/stats [LIC-ID]',
        '/revoke <LIC-ID> [reason]',
        '/unrevoke <LIC-ID>',
        '/extend <LIC-ID> <YYYY-MM-DD|lifetime>',
      ].join('\n'),
    );
    return jsonResponse({ ok: true });
  }

  if (cmd === '/issue') {
    const org = args[1] || '';
    const tier = (args[2] || 'school').toLowerCase() as LicenseTier;
    const boards = Number(args[3] ?? '50');
    const expArg = (args[4] || '').toLowerCase();
    const offlineOnly = args.slice(5).some((a) => a.toLowerCase() === 'offline');

    if (
      !org ||
      !['school', 'network', 'oem'].includes(tier) ||
      !Number.isInteger(boards) ||
      boards < 0 ||
      !(expArg === 'lifetime' || ISO_DATE_RE.test(expArg))
    ) {
      await sendTelegramMessage(
        env,
        chatId,
        'Usage: /issue "School Name" <school|network|oem> <boards> <YYYY-MM-DD|lifetime> [offline]',
      );
      return jsonResponse({ ok: true });
    }

    const expiresAt = expArg === 'lifetime' ? null : expArg;
    const { payload, token } = await issueAndStoreLicense(
      env,
      { org, tier, maxBoards: boards, expiresAt, offlineOnly },
      nowMs,
    );

    const policySnippet = JSON.stringify({
      licenseKey: token,
      defaultLang: 'en',
      defaultTheme: 'chalk-green',
      disableAutoUpdate: false,
    });

    await sendTelegramMessage(
      env,
      chatId,
      [
        `✓ Issued ${payload.id}`,
        `Org: ${payload.org}`,
        `Tier: ${payload.tier} | Boards: ${payload.maxBoards === 0 ? 'Unlimited' : payload.maxBoards} | Expires: ${payload.expiresAt ?? 'Lifetime'}${payload.offlineOnly ? ' | Offline-only' : ''}`,
        ``,
        `Key:`,
        token,
        ``,
        `policy.json:`,
        policySnippet,
      ].join('\n'),
    );
    return jsonResponse({ ok: true, id: payload.id, token });
  }

  if (cmd === '/stats') {
    const filterId = args[1]?.trim();
    const cutoff = nowMs - ACTIVE_WINDOW_MS;
    const rows = filterId
      ? (
          await env.DB.prepare('SELECT * FROM licenses WHERE id = ?')
            .bind(filterId)
            .all<LicenseRow>()
        ).results
      : (
          await env.DB.prepare('SELECT * FROM licenses ORDER BY created_at DESC LIMIT 15')
            .all<LicenseRow>()
        ).results;

    if (rows.length === 0) {
      await sendTelegramMessage(env, chatId, 'No licenses found.');
      return jsonResponse({ ok: true });
    }

    const lines: string[] = [];
    for (const r of rows) {
      const cntRow = await env.DB.prepare(
        'SELECT COUNT(*) as cnt FROM board_activations WHERE license_id = ? AND last_seen_at >= ?',
      )
        .bind(r.id, cutoff)
        .first<{ cnt: number }>();
      const active = Number(cntRow?.cnt ?? 0);
      const limitStr = r.max_boards === 0 ? '∞' : String(r.max_boards);
      const statusFlag = r.revoked
        ? ' [REVOKED]'
        : r.max_boards > 0 && active > r.max_boards
          ? ' [OVER LIMIT]'
          : '';
      lines.push(
        `${r.id} | ${r.org} (${r.tier}) | ${active}/${limitStr} boards | exp: ${r.expires_at ?? 'Lifetime'}${statusFlag}`,
      );
    }
    await sendTelegramMessage(env, chatId, lines.join('\n'));
    return jsonResponse({ ok: true });
  }

  if (cmd === '/revoke') {
    const id = args[1]?.trim();
    const reason = args.slice(2).join(' ').trim() || 'Revoked by administrator';
    if (!id) {
      await sendTelegramMessage(env, chatId, 'Usage: /revoke <LIC-ID> [reason]');
      return jsonResponse({ ok: true });
    }
    await env.DB.prepare('UPDATE licenses SET revoked = 1, revoke_reason = ? WHERE id = ?')
      .bind(reason, id)
      .run();
    await sendTelegramMessage(env, chatId, `⛔ Revoked ${id} (${reason})`);
    return jsonResponse({ ok: true });
  }

  if (cmd === '/unrevoke') {
    const id = args[1]?.trim();
    if (!id) {
      await sendTelegramMessage(env, chatId, 'Usage: /unrevoke <LIC-ID>');
      return jsonResponse({ ok: true });
    }
    await env.DB.prepare('UPDATE licenses SET revoked = 0, revoke_reason = NULL WHERE id = ?')
      .bind(id)
      .run();
    await sendTelegramMessage(env, chatId, `✓ Restored ${id}`);
    return jsonResponse({ ok: true });
  }

  if (cmd === '/extend') {
    const id = args[1]?.trim();
    const expArg = (args[2] || '').toLowerCase();
    if (!id || !(expArg === 'lifetime' || ISO_DATE_RE.test(expArg))) {
      await sendTelegramMessage(env, chatId, 'Usage: /extend <LIC-ID> <YYYY-MM-DD|lifetime>');
      return jsonResponse({ ok: true });
    }
    const existing = await env.DB.prepare('SELECT * FROM licenses WHERE id = ?')
      .bind(id)
      .first<LicenseRow>();
    if (!existing) {
      await sendTelegramMessage(env, chatId, `License ${id} not found.`);
      return jsonResponse({ ok: true });
    }
    const expiresAt = expArg === 'lifetime' ? null : expArg;
    const renewedPayload: LicensePayload = {
      v: 1,
      id: existing.id,
      org: existing.org,
      tier: existing.tier as LicenseTier,
      maxBoards: existing.max_boards,
      issuedAt: new Date(nowMs).toISOString().slice(0, 10),
      expiresAt,
      ...(existing.offline_only === 1 ? { offlineOnly: true } : {}),
    };
    const newToken = await signLicensePayload(renewedPayload, env.LICENSE_PRIVATE_PEM);
    await env.DB.prepare('UPDATE licenses SET expires_at = ?, token = ?, revoked = 0 WHERE id = ?')
      .bind(expiresAt, newToken, id)
      .run();
    await sendTelegramMessage(
      env,
      chatId,
      `✓ Extended ${id} (${existing.org}) until ${expiresAt ?? 'Lifetime'}\n\nNew Key:\n${newToken}`,
    );
    return jsonResponse({ ok: true, id, token: newToken });
  }

  await sendTelegramMessage(env, chatId, 'Unknown command. Send /help for usage.');
  return jsonResponse({ ok: true });
}

async function handleLemonSqueezyWebhook(
  request: Request,
  env: WorkerEnv,
  nowMs: number,
): Promise<Response> {
  if (!env.LEMONSQUEEZY_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'LemonSqueezy webhook not configured' }, 503);
  }
  const rawBody = await request.text();
  const sig = request.headers.get('X-Signature') || '';
  const valid = await verifyHmacSha256Hex(env.LEMONSQUEEZY_WEBHOOK_SECRET, rawBody, sig);
  if (!valid) {
    return jsonResponse({ error: 'Invalid webhook signature' }, 401);
  }

  const event = JSON.parse(rawBody) as {
    meta?: { event_name?: string; custom_data?: { org?: string; tier?: string } };
    data?: {
      id?: string | number;
      attributes?: {
        user_email?: string;
        user_name?: string;
        first_order_item?: { product_name?: string; variant_name?: string };
      };
    };
  };

  const eventName = event.meta?.event_name || '';
  if (eventName !== 'order_created' && eventName !== 'subscription_payment_success') {
    return jsonResponse({ ok: true, ignored: eventName });
  }

  const orderId = String(event.data?.id || '').trim();
  const orderRef = `ls:${orderId}`;
  const existing = await env.DB.prepare('SELECT id, token FROM licenses WHERE order_ref = ?')
    .bind(orderRef)
    .first<{ id: string; token: string }>();
  if (existing) {
    return jsonResponse({ ok: true, duplicate: true, licenseId: existing.id });
  }

  const attrs = event.data?.attributes;
  const buyerEmail = attrs?.user_email || '';
  const org =
    event.meta?.custom_data?.org?.trim() ||
    attrs?.user_name?.trim() ||
    buyerEmail.split('@')[0] ||
    'Licensed Organization';
  const productLabel = [
    event.meta?.custom_data?.tier || '',
    attrs?.first_order_item?.product_name || '',
    attrs?.first_order_item?.variant_name || '',
  ].join(' ');
  const { tier, maxBoards } = inferTierFromLabel(productLabel);
  const expiresAt = addOneYearIso(nowMs);

  const { payload, token } = await issueAndStoreLicense(
    env,
    { org, tier, maxBoards, expiresAt, buyerEmail, orderRef },
    nowMs,
  );

  await sendLicenseEmail(env, buyerEmail, payload, token);
  if (env.TELEGRAM_ADMIN_CHAT_ID) {
    await sendTelegramMessage(
      env,
      env.TELEGRAM_ADMIN_CHAT_ID,
      `💰 LemonSqueezy Sale: ${payload.org} (${payload.tier}, ${payload.maxBoards} boards)\nID: ${payload.id}\nEmail: ${buyerEmail}`,
    );
  }

  return jsonResponse({ ok: true, licenseId: payload.id });
}

async function handlePaddleWebhook(
  request: Request,
  env: WorkerEnv,
  nowMs: number,
): Promise<Response> {
  if (!env.PADDLE_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Paddle webhook not configured' }, 503);
  }
  const rawBody = await request.text();
  const sigHeader = request.headers.get('Paddle-Signature') || '';
  const valid = await verifyPaddleSignature(env.PADDLE_WEBHOOK_SECRET, sigHeader, rawBody);
  if (!valid) {
    return jsonResponse({ error: 'Invalid Paddle signature' }, 401);
  }

  const event = JSON.parse(rawBody) as {
    event_type?: string;
    data?: {
      id?: string;
      custom_data?: { org?: string; tier?: string; email?: string };
      customer?: { email?: string; name?: string };
      items?: Array<{ price?: { name?: string; description?: string } }>;
    };
  };

  if (event.event_type !== 'transaction.completed') {
    return jsonResponse({ ok: true, ignored: event.event_type });
  }

  const txId = String(event.data?.id || '').trim();
  const orderRef = `paddle:${txId}`;
  const existing = await env.DB.prepare('SELECT id, token FROM licenses WHERE order_ref = ?')
    .bind(orderRef)
    .first<{ id: string; token: string }>();
  if (existing) {
    return jsonResponse({ ok: true, duplicate: true, licenseId: existing.id });
  }

  const buyerEmail = event.data?.custom_data?.email || event.data?.customer?.email || '';
  const org =
    event.data?.custom_data?.org?.trim() ||
    event.data?.customer?.name?.trim() ||
    buyerEmail.split('@')[0] ||
    'Licensed Organization';
  const itemLabel = [
    event.data?.custom_data?.tier || '',
    event.data?.items?.[0]?.price?.name || '',
    event.data?.items?.[0]?.price?.description || '',
  ].join(' ');
  const { tier, maxBoards } = inferTierFromLabel(itemLabel);
  const expiresAt = addOneYearIso(nowMs);

  const { payload, token } = await issueAndStoreLicense(
    env,
    { org, tier, maxBoards, expiresAt, buyerEmail, orderRef },
    nowMs,
  );

  await sendLicenseEmail(env, buyerEmail, payload, token);
  if (env.TELEGRAM_ADMIN_CHAT_ID) {
    await sendTelegramMessage(
      env,
      env.TELEGRAM_ADMIN_CHAT_ID,
      `💰 Paddle Sale: ${payload.org} (${payload.tier}, ${payload.maxBoards} boards)\nID: ${payload.id}\nEmail: ${buyerEmail}`,
    );
  }

  return jsonResponse({ ok: true, licenseId: payload.id });
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  nowMs = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'GET' && path === '/health') {
    return jsonResponse({ ok: true, service: 'opennote-license-server' });
  }

  if (request.method === 'POST' && path === '/api/heartbeat') {
    return handleHeartbeat(request, env, nowMs);
  }

  if (request.method === 'POST' && path.startsWith('/telegram/')) {
    const pathSecret = path.slice('/telegram/'.length);
    return handleTelegram(request, env, pathSecret, nowMs);
  }

  if (request.method === 'POST' && path === '/webhook/lemonsqueezy') {
    return handleLemonSqueezyWebhook(request, env, nowMs);
  }

  if (request.method === 'POST' && path === '/webhook/paddle') {
    return handlePaddleWebhook(request, env, nowMs);
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
};
