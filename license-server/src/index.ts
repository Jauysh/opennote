import {
  constantTimeEqualStrings,
  normalizePhoneForMeta,
  sha256Hex,
  signLicensePayload,
  verifyHmacSha256Hex,
  verifyLicenseToken,
  verifyPaddleSignature,
  verifyPolarSignature,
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

export interface ScheduledControllerLike {
  cron?: string;
  scheduledTime?: number;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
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
  POLAR_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  META_PIXEL_ID?: string;
  META_CAPI_ACCESS_TOKEN?: string;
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
const ALLOWED_SITE_EVENTS = new Set(['pageview', 'download_exe', 'download_msi', 'pricing_click']);
const ALLOWED_LEAD_TIERS = new Set<LicenseTier>(['school', 'network', 'oem']);
const ALLOWED_PAYMENT_METHODS = new Set(['invoice', 'kaspi', 'card']);
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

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

interface LeadRow {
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

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...(extraHeaders || {}) },
  });
}

function normalizeReferrer(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return 'direct';
  try {
    const u = new URL(s.includes('://') ? s : `https://${s}`);
    return (u.hostname || 'direct').toLowerCase().slice(0, 64);
  } catch {
    return s.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 64) || 'direct';
  }
}

async function handleSiteEvent(request: Request, env: WorkerEnv, nowMs: number): Promise<Response> {
  let body: { event?: string; ref?: string };
  try {
    body = (await request.json()) as { event?: string; ref?: string };
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, CORS_HEADERS);
  }

  const event = String(body.event || '').trim().toLowerCase();
  if (!ALLOWED_SITE_EVENTS.has(event)) {
    return jsonResponse({ error: 'Unsupported event' }, 400, CORS_HEADERS);
  }

  const day = new Date(nowMs).toISOString().slice(0, 10);
  const ref = normalizeReferrer(body.ref);
  const cfCountry = (request as Request & { cf?: { country?: string } }).cf?.country;
  const country = String(cfCountry || 'XX')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 2) || 'XX';

  await env.DB.prepare(
    `INSERT INTO site_events (day, event, ref, country, count)
     VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(day, event, ref, country) DO UPDATE SET count = count + 1`,
  )
    .bind(day, event, ref, country)
    .run();

  return jsonResponse({ ok: true }, 200, CORS_HEADERS);
}

export async function buildMetricsReport(env: WorkerEnv, nowMs = Date.now()): Promise<string> {
  let totalGhDownloads = 0;
  let latestTag = 'n/a';
  let latestDownloads = 0;
  let ghAvailable = false;

  try {
    const ghRes = await fetch('https://api.github.com/repos/Jauysh/opennote/releases?per_page=20', {
      headers: {
        'User-Agent': 'OpenNote-License-Server',
        Accept: 'application/vnd.github+json',
      },
    });
    if (ghRes.ok) {
      const releases = (await ghRes.json()) as Array<{
        tag_name?: string;
        assets?: Array<{ name?: string; download_count?: number }>;
      }>;
      if (Array.isArray(releases)) {
        ghAvailable = true;
        releases.forEach((rel, idx) => {
          const relDl = (rel.assets || []).reduce((acc, a) => {
            const name = (a.name || '').toLowerCase();
            if (name.endsWith('.exe') || name.endsWith('.msi')) {
              return acc + Number(a.download_count || 0);
            }
            return acc;
          }, 0);
          totalGhDownloads += relDl;
          if (idx === 0) {
            latestTag = rel.tag_name || 'latest';
            latestDownloads = relDl;
          }
        });
      }
    }
  } catch {
    ghAvailable = false;
  }

  const thirtyDaysAgo = new Date(nowMs - 30 * 86_400_000).toISOString().slice(0, 10);
  const eventRows = (
    await env.DB.prepare('SELECT event, ref, country, count FROM site_events WHERE day >= ?')
      .bind(thirtyDaysAgo)
      .all<{ event: string; ref: string; country: string; count: number }>()
  ).results;

  let pageviews = 0;
  let dlExe = 0;
  let dlMsi = 0;
  let pricingClicks = 0;
  const refMap = new Map<string, number>();
  const countryMap = new Map<string, number>();

  for (const row of eventRows) {
    const cnt = Number(row.count || 0);
    if (row.event === 'pageview') {
      pageviews += cnt;
      refMap.set(row.ref || 'direct', (refMap.get(row.ref || 'direct') || 0) + cnt);
      countryMap.set(row.country || 'XX', (countryMap.get(row.country || 'XX') || 0) + cnt);
    } else if (row.event === 'download_exe') {
      dlExe += cnt;
    } else if (row.event === 'download_msi') {
      dlMsi += cnt;
    } else if (row.event === 'pricing_click') {
      pricingClicks += cnt;
    }
  }

  const topRefs = Array.from(refMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}(${v})`)
    .join(', ');
  const topCountries = Array.from(countryMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}(${v})`)
    .join(', ');
  const totalSiteClicks = dlExe + dlMsi;
  const dlConv = pageviews > 0 ? `${((totalSiteClicks / pageviews) * 100).toFixed(1)}%` : '0%';

  const activeCutoff = nowMs - ACTIVE_WINDOW_MS;
  const licRows = (
    await env.DB.prepare('SELECT * FROM licenses WHERE revoked = 0').all<LicenseRow>()
  ).results;
  const boardCounts = (
    await env.DB.prepare(
      'SELECT license_id, COUNT(*) as cnt FROM board_activations WHERE last_seen_at >= ? GROUP BY license_id',
    )
      .bind(activeCutoff)
      .all<{ license_id: string; cnt: number }>()
  ).results;

  const boardByLic = new Map<string, number>();
  let totalActiveBoards = 0;
  for (const b of boardCounts) {
    const c = Number(b.cnt || 0);
    boardByLic.set(b.license_id, c);
    totalActiveBoards += c;
  }

  let schoolCnt = 0;
  let networkCnt = 0;
  let oemCnt = 0;
  let expiring30d = 0;
  let overLimitCnt = 0;

  for (const lic of licRows) {
    if (lic.tier === 'school') schoolCnt += 1;
    else if (lic.tier === 'network') networkCnt += 1;
    else if (lic.tier === 'oem') oemCnt += 1;

    if (lic.expires_at) {
      const daysLeft = Math.ceil((Date.parse(`${lic.expires_at}T23:59:59Z`) - nowMs) / 86_400_000);
      if (daysLeft >= 0 && daysLeft <= 30) expiring30d += 1;
    }
    const active = boardByLic.get(lic.id) || 0;
    if (lic.max_boards > 0 && active > lic.max_boards) overLimitCnt += 1;
  }

  const estArr = schoolCnt * 199 + networkCnt * 899;

  return [
    '📊 OpenNote Metrics (30d)',
    '',
    `⬇️ GitHub Downloads: ${ghAvailable ? `${totalGhDownloads} total (${latestTag}: ${latestDownloads})` : 'unavailable'}`,
    `🌐 Landing (30d): ${pageviews} views | ${dlExe} EXE + ${dlMsi} MSI (${dlConv}) | ${pricingClicks} pricing clicks`,
    `🔗 Top refs: ${topRefs || 'none'}`,
    `🗺️ Top countries: ${topCountries || 'none'}`,
    '',
    `🏫 Active Licenses: ${licRows.length} (School: ${schoolCnt}, Network: ${networkCnt}, OEM: ${oemCnt})`,
    `💰 Est. ARR: $${estArr}/yr`,
    `🖥️ Active Boards (45d): ${totalActiveBoards}`,
    `⚠️ Alerts: ${expiring30d} expiring <=30d | ${overLimitCnt} over limit`,
  ].join('\n');
}

export async function runDailyAlerts(
  env: WorkerEnv,
  nowMs = Date.now(),
): Promise<{ alertsSent: number }> {
  if (!env.TELEGRAM_ADMIN_CHAT_ID || !env.TELEGRAM_BOT_TOKEN) {
    return { alertsSent: 0 };
  }

  const licRows = (
    await env.DB.prepare('SELECT * FROM licenses WHERE revoked = 0').all<LicenseRow>()
  ).results;
  const activeCutoff = nowMs - ACTIVE_WINDOW_MS;
  const monthKey = new Date(nowMs).toISOString().slice(0, 7);
  let alertsSent = 0;

  for (const r of licRows) {
    const cntRow = await env.DB.prepare(
      'SELECT COUNT(*) as cnt FROM board_activations WHERE license_id = ? AND last_seen_at >= ?',
    )
      .bind(r.id, activeCutoff)
      .first<{ cnt: number }>();
    const activeBoards = Number(cntRow?.cnt ?? 0);

    if (r.expires_at) {
      const daysLeft = Math.ceil((Date.parse(`${r.expires_at}T23:59:59Z`) - nowMs) / 86_400_000);
      let alertKey: string | null = null;
      let prefix = '';
      if (daysLeft >= 0 && daysLeft <= 7) {
        alertKey = `exp_7d:${r.expires_at}`;
        prefix = `🚨 7 күн қалды (${daysLeft}d)`;
      } else if (daysLeft > 7 && daysLeft <= 30) {
        alertKey = `exp_30d:${r.expires_at}`;
        prefix = `⏰ 30 күн қалды (${daysLeft}d)`;
      }

      if (alertKey) {
        const logged = await env.DB.prepare(
          'SELECT 1 as ok FROM alert_log WHERE license_id = ? AND alert_key = ?',
        )
          .bind(r.id, alertKey)
          .first<{ ok: number }>();
        if (!logged) {
          await env.DB.prepare(
            'INSERT INTO alert_log (license_id, alert_key, sent_at) VALUES (?, ?, ?)',
          )
            .bind(r.id, alertKey, nowMs)
            .run();
          await sendTelegramMessage(
            env,
            env.TELEGRAM_ADMIN_CHAT_ID,
            `${prefix}: ${r.org} (${r.id})\nExpires: ${r.expires_at} | Active boards: ${activeBoards}/${r.max_boards === 0 ? '∞' : r.max_boards}`,
          );
          alertsSent += 1;
        }
      }
    }

    if (r.max_boards > 0 && activeBoards > r.max_boards) {
      const overKey = `over_limit:${monthKey}`;
      const logged = await env.DB.prepare(
        'SELECT 1 as ok FROM alert_log WHERE license_id = ? AND alert_key = ?',
      )
        .bind(r.id, overKey)
        .first<{ ok: number }>();
      if (!logged) {
        await env.DB.prepare(
          'INSERT INTO alert_log (license_id, alert_key, sent_at) VALUES (?, ?, ?)',
        )
          .bind(r.id, overKey, nowMs)
          .run();
        await sendTelegramMessage(
          env,
          env.TELEGRAM_ADMIN_CHAT_ID,
          `📈 Over-limit Upsell: ${r.org} (${r.id})\nActive boards: ${activeBoards}/${r.max_boards} (${r.tier})`,
        );
        alertsSent += 1;
      }
    }
  }

  return { alertsSent };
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

function generateLeadId(nowMs: number): string {
  const year = new Date(nowMs).getUTCFullYear();
  const rand = new Uint8Array(3);
  globalThis.crypto.getRandomValues(rand);
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `LEAD-${year}-${hex}`;
}

async function handleLeadRequest(
  request: Request,
  env: WorkerEnv,
  nowMs: number,
): Promise<Response> {
  let body: {
    org?: string;
    tier?: string;
    boards?: number | string;
    contact?: string;
    paymentMethod?: string;
    notes?: string;
    website?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, CORS_HEADERS);
  }

  // Invisible honeypot field: silently ignore spam bots
  if (String(body.website || '').trim()) {
    return jsonResponse({ ok: true }, 200, CORS_HEADERS);
  }

  const org = String(body.org || '').trim().slice(0, 120);
  const contact = String(body.contact || '').trim().slice(0, 120);
  const tier = String(body.tier || 'school').trim().toLowerCase() as LicenseTier;
  const rawBoards = Number(body.boards ?? 50);
  const boards = Number.isFinite(rawBoards)
    ? Math.max(1, Math.min(10000, Math.round(rawBoards)))
    : 50;
  const rawPay = String(body.paymentMethod || 'invoice').trim().toLowerCase();
  const paymentMethod = ALLOWED_PAYMENT_METHODS.has(rawPay) ? rawPay : 'invoice';
  const notes = String(body.notes || '').trim().slice(0, 400) || null;

  if (org.length < 2 || contact.length < 3 || !ALLOWED_LEAD_TIERS.has(tier)) {
    return jsonResponse(
      { error: 'Please provide organization name, valid plan, and contact details.' },
      400,
      CORS_HEADERS,
    );
  }

  const id = generateLeadId(nowMs);
  const createdAt = new Date(nowMs).toISOString();
  const cfCountry = (request as Request & { cf?: { country?: string } }).cf?.country;
  const country =
    String(cfCountry || 'XX')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 2) || 'XX';

  await env.DB.prepare(
    `INSERT INTO leads (id, org, tier, boards, contact, payment_method, notes, country, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, org, tier, boards, contact, paymentMethod, notes, country, createdAt)
    .run();

  if (env.TELEGRAM_ADMIN_CHAT_ID) {
    const safeOrg = org.replace(/"/g, "'");
    const nextYear = addOneYearIso(nowMs);
    const lines = [
      `📩 New License Lead (${id})`,
      `Org: ${org}`,
      `Tier: ${tier} | Boards: ${boards} | Payment: ${paymentMethod} | Country: ${country}`,
      `Contact: ${contact}`,
    ];
    if (notes) lines.push(`Notes: ${notes}`);
    lines.push('', 'Quick issue after payment:', `/issue "${safeOrg}" ${tier} ${boards} ${nextYear}`);
    await sendTelegramMessage(env, env.TELEGRAM_ADMIN_CHAT_ID, lines.join('\n'));
  }

  await sendMetaCapiEvent(
    env,
    {
      eventName: 'Lead',
      eventId: id,
      email: contact.includes('@') ? contact : null,
      phone: contact.includes('@') ? null : contact,
      value: tier === 'network' ? 899 : 199,
      currency: 'USD',
      customData: { tier, boards, payment_method: paymentMethod },
    },
    nowMs,
  );

  return jsonResponse({ ok: true, id }, 200, CORS_HEADERS);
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

async function sendMetaCapiEvent(
  env: WorkerEnv,
  input: {
    eventName: 'Lead' | 'Purchase';
    eventId: string;
    email?: string | null;
    phone?: string | null;
    value?: number;
    currency?: string;
    customData?: Record<string, unknown>;
  },
  nowMs: number,
): Promise<void> {
  const pixelId = String(env.META_PIXEL_ID || '').trim();
  const token = String(env.META_CAPI_ACCESS_TOKEN || '').trim();
  if (!pixelId || !/^\d{6,20}$/.test(pixelId) || !token) return;

  const userData: Record<string, string[]> = {};
  if (input.email && input.email.includes('@')) {
    userData.em = [await sha256Hex(input.email.trim().toLowerCase())];
  }
  if (input.phone) {
    const norm = normalizePhoneForMeta(input.phone);
    if (norm.length >= 10) {
      userData.ph = [await sha256Hex(norm)];
    }
  }

  const customData: Record<string, unknown> = { ...(input.customData || {}) };
  if (typeof input.value === 'number' && Number.isFinite(input.value)) {
    customData.value = input.value;
    customData.currency = input.currency || 'USD';
  }

  await fetch(
    `https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [
          {
            event_name: input.eventName,
            event_time: Math.floor(nowMs / 1000),
            action_source: 'website',
            event_id: input.eventId,
            event_source_url: 'https://opennote.niaz.kz/',
            user_data: userData,
            ...(Object.keys(customData).length > 0 ? { custom_data: customData } : {}),
          },
        ],
      }),
    },
  ).catch(() => undefined);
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
        '/metrics',
        '/leads',
        '/revoke <LIC-ID> [reason]',
        '/unrevoke <LIC-ID>',
        '/extend <LIC-ID> <YYYY-MM-DD|lifetime>',
      ].join('\n'),
    );
    return jsonResponse({ ok: true });
  }

  if (cmd === '/leads') {
    const rows = (
      await env.DB.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 15').all<LeadRow>()
    ).results;
    if (rows.length === 0) {
      await sendTelegramMessage(env, chatId, 'No license inquiries yet.');
      return jsonResponse({ ok: true });
    }
    const lines = rows.map(
      (r) =>
        `${r.id} | ${r.org} (${r.tier}, ${r.boards}) | ${r.payment_method} | ${r.contact} [${r.country}] ${r.created_at.slice(0, 10)}`,
    );
    await sendTelegramMessage(env, chatId, `📩 Recent Leads:\n${lines.join('\n')}`);
    return jsonResponse({ ok: true });
  }

  if (cmd === '/metrics') {
    const report = await buildMetricsReport(env, nowMs);
    await sendTelegramMessage(env, chatId, report);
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

  await sendMetaCapiEvent(
    env,
    {
      eventName: 'Purchase',
      eventId: orderRef,
      email: buyerEmail,
      value: payload.tier === 'network' ? 899 : 199,
      currency: 'USD',
      customData: { tier: payload.tier, boards: payload.maxBoards },
    },
    nowMs,
  );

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

  await sendMetaCapiEvent(
    env,
    {
      eventName: 'Purchase',
      eventId: orderRef,
      email: buyerEmail,
      value: payload.tier === 'network' ? 899 : 199,
      currency: 'USD',
      customData: { tier: payload.tier, boards: payload.maxBoards },
    },
    nowMs,
  );

  return jsonResponse({ ok: true, licenseId: payload.id });
}

async function handlePolarWebhook(
  request: Request,
  env: WorkerEnv,
  nowMs: number,
): Promise<Response> {
  if (!env.POLAR_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Polar webhook not configured' }, 503);
  }
  const rawBody = await request.text();
  const webhookId = request.headers.get('webhook-id') || '';
  const webhookTimestamp = request.headers.get('webhook-timestamp') || '';
  const webhookSignature = request.headers.get('webhook-signature') || '';

  const valid = await verifyPolarSignature(
    env.POLAR_WEBHOOK_SECRET,
    webhookId,
    webhookTimestamp,
    webhookSignature,
    rawBody,
    nowMs,
  );
  if (!valid) {
    return jsonResponse({ error: 'Invalid Polar signature' }, 401);
  }

  const event = JSON.parse(rawBody) as {
    type?: string;
    data?: {
      id?: string;
      amount?: number;
      billing_name?: string | null;
      customer?: { email?: string; name?: string | null };
      user?: { email?: string; name?: string | null };
      custom_field_data?: Record<string, unknown>;
      product?: { name?: string; description?: string };
      products?: Array<{ name?: string; description?: string }>;
      items?: Array<{ label?: string; product_id?: string }>;
    };
  };

  if (event.type !== 'order.paid') {
    return jsonResponse({ ok: true, ignored: event.type || 'unknown' });
  }

  const orderId = String(event.data?.id || webhookId || '').trim();
  const orderRef = `polar:${orderId}`;
  const existing = await env.DB.prepare('SELECT id, token FROM licenses WHERE order_ref = ?')
    .bind(orderRef)
    .first<{ id: string; token: string }>();
  if (existing) {
    return jsonResponse({ ok: true, duplicate: true, licenseId: existing.id });
  }

  const data = event.data || {};
  const buyerEmail = data.customer?.email || data.user?.email || '';
  const customOrg =
    typeof data.custom_field_data?.organization === 'string'
      ? data.custom_field_data.organization
      : typeof data.custom_field_data?.org === 'string'
        ? data.custom_field_data.org
        : '';
  const org =
    customOrg.trim() ||
    String(data.billing_name || '').trim() ||
    String(data.customer?.name || '').trim() ||
    buyerEmail.split('@')[0] ||
    'Licensed Organization';

  const label = [
    data.product?.name || '',
    data.products?.[0]?.name || '',
    data.product?.description || '',
    data.items?.[0]?.label || '',
  ].join(' ');
  if (label.trim() && !label.toLowerCase().includes('opennote')) {
    return jsonResponse({ ok: true, ignored: 'non_opennote_product' });
  }
  let { tier, maxBoards } = inferTierFromLabel(label);
  if (tier === 'school' && Number(data.amount || 0) >= 80000) {
    tier = 'network';
    maxBoards = 250;
  }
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
      [
        `💰 Polar Sale: ${payload.org} (${payload.tier}, ${payload.maxBoards} boards)`,
        `ID: ${payload.id}`,
        `Email: ${buyerEmail || 'n/a'}`,
        `Key:\n${token}`,
      ].join('\n'),
    );
  }

  await sendMetaCapiEvent(
    env,
    {
      eventName: 'Purchase',
      eventId: orderRef,
      email: buyerEmail,
      value: payload.tier === 'network' ? 899 : 199,
      currency: 'USD',
      customData: { tier: payload.tier, boards: payload.maxBoards },
    },
    nowMs,
  );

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

  if (request.method === 'OPTIONS' && path === '/api/event') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method === 'POST' && path === '/api/event') {
    return handleSiteEvent(request, env, nowMs);
  }

  if (request.method === 'OPTIONS' && path === '/api/lead') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method === 'POST' && path === '/api/lead') {
    return handleLeadRequest(request, env, nowMs);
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

  if (request.method === 'POST' && path === '/webhook/polar') {
    return handlePolarWebhook(request, env, nowMs);
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
  scheduled(
    _controller: ScheduledControllerLike,
    env: WorkerEnv,
    ctx: ExecutionContextLike,
  ): void {
    ctx.waitUntil(runDailyAlerts(env));
  },
};
