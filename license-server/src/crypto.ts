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

const VALID_TIERS = new Set<string>(['school', 'network', 'oem']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function base64ToBytes(input: string): Uint8Array | null {
  try {
    const bin = atob(input.trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array | null {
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

export function pemToPkcs8Bytes(pem: string): Uint8Array {
  const clean = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return constantTimeEqualBytes(enc.encode(a), enc.encode(b));
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function signLicensePayload(
  payload: LicensePayload,
  privatePem: string,
): Promise<string> {
  const der = pemToPkcs8Bytes(privatePem);
  const privKey = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    der as BufferSource,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const msg = new TextEncoder().encode(`ON1.${payloadB64}`);
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privKey,
    msg,
  );
  return `ON1.${payloadB64}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

export async function verifyLicenseToken(
  token: string,
  publicJwk: JsonWebKey,
): Promise<LicensePayload | null> {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'ON1') return null;

  const sigBytes = base64UrlToBytes(parts[2]);
  if (!sigBytes || sigBytes.length !== 64) return null;

  const payloadBytes = base64UrlToBytes(parts[1]);
  if (!payloadBytes) return null;

  try {
    const pubKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const msg = new TextEncoder().encode(`ON1.${parts[1]}`);
    const ok = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes as BufferSource,
      msg,
    );
    if (!ok) return null;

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

    const res: LicensePayload = {
      v: 1,
      id: decoded.id.trim(),
      org: decoded.org.trim(),
      tier: decoded.tier as LicenseTier,
      maxBoards: decoded.maxBoards,
      issuedAt: decoded.issuedAt,
      expiresAt: decoded.expiresAt,
    };
    if (decoded.offlineOnly === true) {
      res.offlineOnly = true;
    }
    return res;
  } catch {
    return null;
  }
}

export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  expectedHex: string,
): Promise<boolean> {
  const expected = hexToBytes(expectedHex);
  if (!secret || !expected) return false;
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const actualBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  );
  return constantTimeEqualBytes(new Uint8Array(actualBuf), expected);
}

export async function verifyPaddleSignature(
  secret: string,
  header: string,
  rawBody: string,
): Promise<boolean> {
  if (!secret || !header) return false;
  let ts = '';
  let h1 = '';
  for (const part of header.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === 'ts' && v) ts = v;
    if (k === 'h1' && v) h1 = v;
  }
  if (!ts || !h1) return false;
  return verifyHmacSha256Hex(secret, `${ts}:${rawBody}`, h1);
}

async function hmacSha256Base64(keyBytes: Uint8Array, message: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  );
  return bytesToBase64(new Uint8Array(sigBuf));
}

export async function verifyPolarSignature(
  secret: string,
  webhookId: string,
  webhookTimestamp: string,
  signatureHeader: string,
  rawBody: string,
  nowMs?: number,
): Promise<boolean> {
  const cleanSecret = secret.trim();
  const id = webhookId.trim();
  const ts = webhookTimestamp.trim();
  if (!cleanSecret || !id || !ts || !signatureHeader.trim()) return false;

  if (nowMs !== undefined) {
    const tsSec = Number(ts);
    if (!Number.isFinite(tsSec) || Math.abs(Math.floor(nowMs / 1000) - tsSec) > 300) {
      return false;
    }
  }

  const expectedSigs: string[] = [];
  for (const part of signatureHeader.trim().split(/\s+/)) {
    if (part.startsWith('v1,')) {
      const sig = part.slice(3).trim();
      if (sig) expectedSigs.push(sig);
    }
  }
  if (expectedSigs.length === 0) return false;

  const signedContent = `${id}.${ts}.${rawBody}`;
  const rawKeySig = await hmacSha256Base64(new TextEncoder().encode(cleanSecret), signedContent);
  if (expectedSigs.some((s) => constantTimeEqualStrings(s, rawKeySig))) {
    return true;
  }

  if (cleanSecret.startsWith('whsec_')) {
    const decoded = base64ToBytes(cleanSecret.slice(6));
    if (decoded && decoded.length > 0) {
      const stdSig = await hmacSha256Base64(decoded, signedContent);
      if (expectedSigs.some((s) => constantTimeEqualStrings(s, stdSig))) {
        return true;
      }
    }
  }

  return false;
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizePhoneForMeta(raw: string): string {
  const digits = raw.replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}
