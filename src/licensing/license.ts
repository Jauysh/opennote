export type LicenseTier = 'school' | 'network' | 'oem';

export interface LicensePayload {
  v: 1;
  id: string;
  org: string;
  tier: LicenseTier;
  maxBoards: number;
  issuedAt: string;
  expiresAt: string | null;
  offlineOnly?: boolean;
}

export interface DeploymentContext {
  domainName: string | null;
  hasFleetPolicy: boolean;
  firstSeenEpochMs: number;
}

export interface OnlineLicenseCheckResult {
  status: 'ok' | 'over_limit' | 'revoked' | 'offline';
  activeBoards?: number | null;
  maxBoards?: number | null;
  reason?: string | null;
  offlineGrace?: boolean;
}

export type LicenseStatusKind =
  | 'licensed'
  | 'personal-free'
  | 'org-evaluation'
  | 'org-evaluation-expired'
  | 'expired-license'
  | 'revoked-license';

export interface LicenseEvaluationState {
  kind: LicenseStatusKind;
  payload: LicensePayload | null;
  domainName: string | null;
  hasFleetPolicy: boolean;
  evalDaysRemaining: number;
  isEnterpriseUnlocked: boolean;
  showPdfEvalFooter: boolean;
  onlineStatus?: OnlineLicenseCheckResult | null;
}

export const DEFAULT_LICENSE_SERVER_URL = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_LICENSE_SERVER_URL || ''
).trim();

export const EVAL_WINDOW_DAYS = 40;

export const PDF_EVAL_FOOTER_TEXT =
  'OpenNote Organization Evaluation — Commercial Site License required: jauysh.github.io/opennote';

export const OPENNOTE_LICENSE_PUBLIC_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: '-6OfFZcxPCrLP90ot1Iwh5s_ScPG2aBWZHo0FB3NmPw',
  y: 'o16fVPXwFwIMlYXjiuYIlh_KySHzEPq3NLIrwDxVLt0',
};

const VALID_TIERS = new Set<string>(['school', 'network', 'oem']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9\-_]+$/.test(input)) return null;
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (b64.length % 4)) % 4;
  const padded = b64 + '='.repeat(padLen);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function verifyLicenseKey(
  token: string,
  publicJwk: JsonWebKey = OPENNOTE_LICENSE_PUBLIC_JWK,
): Promise<LicensePayload | null> {
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'ON1') return null;

  const sigBytes = base64UrlToBytes(parts[2]);
  if (!sigBytes || sigBytes.length !== 64) return null;

  const payloadBytes = base64UrlToBytes(parts[1]);
  if (!payloadBytes) return null;

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;

  try {
    const key = await subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const msgBytes = new TextEncoder().encode(`ON1.${parts[1]}`);
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBytes as BufferSource,
      msgBytes,
    );
    if (!valid) return null;

    const decoded = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<LicensePayload>;
    if (
      decoded.v !== 1 ||
      typeof decoded.id !== 'string' ||
      !decoded.id.trim() ||
      typeof decoded.org !== 'string' ||
      !decoded.org.trim() ||
      typeof decoded.tier !== 'string' ||
      !VALID_TIERS.has(decoded.tier) ||
      typeof decoded.maxBoards !== 'number' ||
      !Number.isInteger(decoded.maxBoards) ||
      decoded.maxBoards < 0 ||
      typeof decoded.issuedAt !== 'string' ||
      !ISO_DATE_RE.test(decoded.issuedAt) ||
      !(
        decoded.expiresAt === null ||
        (typeof decoded.expiresAt === 'string' && ISO_DATE_RE.test(decoded.expiresAt))
      )
    ) {
      return null;
    }

    const result: LicensePayload = {
      v: 1,
      id: decoded.id.trim(),
      org: decoded.org.trim(),
      tier: decoded.tier as LicenseTier,
      maxBoards: decoded.maxBoards,
      issuedAt: decoded.issuedAt,
      expiresAt: decoded.expiresAt,
    };
    if (decoded.offlineOnly === true) {
      result.offlineOnly = true;
    }
    return result;
  } catch {
    return null;
  }
}

export function isLicenseExpired(payload: LicensePayload, nowMs = Date.now()): boolean {
  if (payload.expiresAt === null) return false;
  const endOfDayMs = Date.parse(`${payload.expiresAt}T23:59:59Z`);
  if (Number.isNaN(endOfDayMs)) return true;
  return endOfDayMs < nowMs;
}

export function shouldRunOnlineHeartbeat(
  state: LicenseEvaluationState,
  serverUrl: string,
): boolean {
  if (!serverUrl.trim()) return false;
  if (state.kind !== 'licensed' && state.kind !== 'revoked-license') return false;
  if (!state.payload) return false;
  if (state.payload.expiresAt === null) return false;
  if (state.payload.offlineOnly) return false;
  return true;
}

export async function evaluateLicenseState(options: {
  licenseKey: string | null;
  context: DeploymentContext;
  nowMs?: number;
  publicJwk?: JsonWebKey;
  onlineStatus?: OnlineLicenseCheckResult | null;
}): Promise<LicenseEvaluationState> {
  const now = options.nowMs ?? Date.now();
  const ctx = options.context;

  if (options.licenseKey?.trim()) {
    const payload = await verifyLicenseKey(options.licenseKey, options.publicJwk);
    if (payload) {
      if (!isLicenseExpired(payload, now)) {
        if (options.onlineStatus?.status === 'revoked') {
          return {
            kind: 'revoked-license',
            payload,
            domainName: ctx.domainName,
            hasFleetPolicy: ctx.hasFleetPolicy,
            evalDaysRemaining: 0,
            isEnterpriseUnlocked: false,
            showPdfEvalFooter: true,
            onlineStatus: options.onlineStatus,
          };
        }
        return {
          kind: 'licensed',
          payload,
          domainName: ctx.domainName,
          hasFleetPolicy: ctx.hasFleetPolicy,
          evalDaysRemaining: 0,
          isEnterpriseUnlocked: true,
          showPdfEvalFooter: false,
          onlineStatus: options.onlineStatus ?? null,
        };
      }
      return {
        kind: 'expired-license',
        payload,
        domainName: ctx.domainName,
        hasFleetPolicy: ctx.hasFleetPolicy,
        evalDaysRemaining: 0,
        isEnterpriseUnlocked: false,
        showPdfEvalFooter: true,
        onlineStatus: options.onlineStatus ?? null,
      };
    }
  }

  const isOrgDeployment = Boolean(ctx.domainName?.trim()) || ctx.hasFleetPolicy;
  if (!isOrgDeployment) {
    return {
      kind: 'personal-free',
      payload: null,
      domainName: null,
      hasFleetPolicy: false,
      evalDaysRemaining: EVAL_WINDOW_DAYS,
      isEnterpriseUnlocked: false,
      showPdfEvalFooter: false,
    };
  }

  const elapsedDays = Math.max(0, Math.floor((now - ctx.firstSeenEpochMs) / 86_400_000));
  const remaining = Math.max(0, EVAL_WINDOW_DAYS - elapsedDays);

  if (remaining > 0) {
    return {
      kind: 'org-evaluation',
      payload: null,
      domainName: ctx.domainName,
      hasFleetPolicy: ctx.hasFleetPolicy,
      evalDaysRemaining: remaining,
      isEnterpriseUnlocked: true,
      showPdfEvalFooter: false,
    };
  }

  return {
    kind: 'org-evaluation-expired',
    payload: null,
    domainName: ctx.domainName,
    hasFleetPolicy: ctx.hasFleetPolicy,
    evalDaysRemaining: 0,
    isEnterpriseUnlocked: false,
    showPdfEvalFooter: true,
  };
}
