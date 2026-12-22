import { describe, expect, it } from 'vitest';
import {
  EVAL_WINDOW_DAYS,
  PDF_EVAL_FOOTER_TEXT,
  evaluateLicenseState,
  isLicenseExpired,
  shouldRunOnlineHeartbeat,
  verifyLicenseKey,
  type LicensePayload,
} from '../src/licensing/license';
import { BoardStore } from '../src/engine/store';
import { exportDocumentToPdfBytes } from '../src/pdf/pdfService';

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createEphemeralTestKeypair(): Promise<{
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const fullJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicJwk: { kty: fullJwk.kty, crv: fullJwk.crv, x: fullJwk.x, y: fullJwk.y },
  };
}

async function signTestPayload(payload: LicensePayload, privateKey: CryptoKey): Promise<string> {
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const msg = new TextEncoder().encode(`ON1.${payloadB64}`);
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    msg,
  );
  return `ON1.${payloadB64}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

describe('Offline ECDSA P-256 License Verification & AD/Fleet Evaluation Engine', () => {
  const DAY_MS = 86_400_000;
  const BASE_NOW = Date.parse('2026-12-22T12:00:00Z');

  it('verifies a valid signed School Site key and unlocks enterprise features with zero PDF footer', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2026-TEST01',
      org: 'Example Academy',
      tier: 'school',
      maxBoards: 50,
      issuedAt: '2026-12-22',
      expiresAt: '2027-12-22',
    };
    const token = await signTestPayload(payload, privateKey);
    const verified = await verifyLicenseKey(token, publicJwk);
    expect(verified).toEqual(payload);
    expect(isLicenseExpired(verified!, BASE_NOW)).toBe(false);

    const state = await evaluateLicenseState({
      licenseKey: token,
      context: {
        domainName: 'academy.local',
        hasFleetPolicy: true,
        firstSeenEpochMs: BASE_NOW - 100 * DAY_MS,
      },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(state.kind).toBe('licensed');
    expect(state.isEnterpriseUnlocked).toBe(true);
    expect(state.showPdfEvalFooter).toBe(false);
    expect(state.payload?.org).toBe('Example Academy');
  });

  it('supports Lifetime keys (expiresAt: null) that remain valid forever', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2026-LIFE',
      org: 'Sample School Network',
      tier: 'network',
      maxBoards: 0,
      issuedAt: '2026-12-22',
      expiresAt: null,
    };
    const token = await signTestPayload(payload, privateKey);
    const farFuture = Date.parse('2099-06-15T12:00:00Z');

    const state = await evaluateLicenseState({
      licenseKey: token,
      context: { domainName: 'network.edu', hasFleetPolicy: true, firstSeenEpochMs: BASE_NOW },
      nowMs: farFuture,
      publicJwk,
    });
    expect(state.kind).toBe('licensed');
    expect(state.isEnterpriseUnlocked).toBe(true);
    expect(state.showPdfEvalFooter).toBe(false);
  });

  it('rejects tampered payloads, altered signatures, and unsigned strings', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2026-TAMPER',
      org: 'Original School',
      tier: 'school',
      maxBoards: 50,
      issuedAt: '2026-12-22',
      expiresAt: '2027-01-01',
    };
    const token = await signTestPayload(payload, privateKey);
    const [prefix, , sig] = token.split('.');

    const forgedPayload = { ...payload, org: 'Forged Corp', expiresAt: null };
    const forgedB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(forgedPayload)));
    const tamperedToken = `${prefix}.${forgedB64}.${sig}`;

    expect(await verifyLicenseKey(tamperedToken, publicJwk)).toBeNull();
    expect(await verifyLicenseKey('Random Organization Name', publicJwk)).toBeNull();
    expect(await verifyLicenseKey('ON1.invalid.sig', publicJwk)).toBeNull();
  });

  it('marks expired signed licenses as expired-license with non-blocking PDF footer', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2025-OLD',
      org: 'Expired School',
      tier: 'school',
      maxBoards: 50,
      issuedAt: '2024-12-01',
      expiresAt: '2025-12-01',
    };
    const token = await signTestPayload(payload, privateKey);
    const state = await evaluateLicenseState({
      licenseKey: token,
      context: {
        domainName: 'expired.local',
        hasFleetPolicy: true,
        firstSeenEpochMs: BASE_NOW - 200 * DAY_MS,
      },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(state.kind).toBe('expired-license');
    expect(state.isEnterpriseUnlocked).toBe(false);
    expect(state.showPdfEvalFooter).toBe(true);
  });

  it('keeps individual WORKGROUP personal teachers forever free with zero nags or PDF footers', async () => {
    const { publicJwk } = await createEphemeralTestKeypair();
    const state = await evaluateLicenseState({
      licenseKey: null,
      context: {
        domainName: null,
        hasFleetPolicy: false,
        firstSeenEpochMs: BASE_NOW - 500 * DAY_MS,
      },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(state.kind).toBe('personal-free');
    expect(state.showPdfEvalFooter).toBe(false);
    expect(state.evalDaysRemaining).toBe(EVAL_WINDOW_DAYS);
  });

  it('enforces 40-day evaluation for unlicensed AD Domain / fleet deployments', async () => {
    const { publicJwk } = await createEphemeralTestKeypair();
    const day10 = await evaluateLicenseState({
      licenseKey: null,
      context: {
        domainName: 'school.local',
        hasFleetPolicy: false,
        firstSeenEpochMs: BASE_NOW - 10 * DAY_MS,
      },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(day10.kind).toBe('org-evaluation');
    expect(day10.evalDaysRemaining).toBe(30);
    expect(day10.isEnterpriseUnlocked).toBe(true);
    expect(day10.showPdfEvalFooter).toBe(false);

    const day45 = await evaluateLicenseState({
      licenseKey: null,
      context: {
        domainName: 'school.local',
        hasFleetPolicy: true,
        firstSeenEpochMs: BASE_NOW - 45 * DAY_MS,
      },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(day45.kind).toBe('org-evaluation-expired');
    expect(day45.evalDaysRemaining).toBe(0);
    expect(day45.isEnterpriseUnlocked).toBe(false);
    expect(day45.showPdfEvalFooter).toBe(true);
  });

  it('exports valid PDF bytes both with and without the unlicensed organization evaluation footer', async () => {
    const store = new BoardStore();
    const withNotice = await exportDocumentToPdfBytes(store.doc, {
      printFriendlyWhite: true,
      evaluationNotice: PDF_EVAL_FOOTER_TEXT,
    });
    const withoutNotice = await exportDocumentToPdfBytes(store.doc, {
      printFriendlyWhite: true,
    });
    expect(new TextDecoder().decode(withNotice.slice(0, 5))).toBe('%PDF-');
    expect(withNotice.byteLength).toBeGreaterThan(withoutNotice.byteLength);
  });

  it('transitions a valid key to revoked-license when onlineStatus is revoked', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2026-REV',
      org: 'Revoked Academy',
      tier: 'school',
      maxBoards: 50,
      issuedAt: '2026-12-22',
      expiresAt: '2027-12-22',
    };
    const token = await signTestPayload(payload, privateKey);
    const state = await evaluateLicenseState({
      licenseKey: token,
      context: { domainName: 'revoked.local', hasFleetPolicy: true, firstSeenEpochMs: BASE_NOW },
      nowMs: BASE_NOW,
      publicJwk,
      onlineStatus: { status: 'revoked', reason: 'Key leaked publicly' },
    });
    expect(state.kind).toBe('revoked-license');
    expect(state.isEnterpriseUnlocked).toBe(false);
    expect(state.showPdfEvalFooter).toBe(true);
    expect(state.onlineStatus?.reason).toBe('Key leaked publicly');
  });

  it('keeps over_limit licenses unlocked in class while surfacing onlineStatus for admin notice', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const payload: LicensePayload = {
      v: 1,
      id: 'LIC-2026-OVER',
      org: 'Growing School',
      tier: 'school',
      maxBoards: 50,
      issuedAt: '2026-12-22',
      expiresAt: '2027-12-22',
    };
    const token = await signTestPayload(payload, privateKey);
    const state = await evaluateLicenseState({
      licenseKey: token,
      context: { domainName: 'growing.local', hasFleetPolicy: true, firstSeenEpochMs: BASE_NOW },
      nowMs: BASE_NOW,
      publicJwk,
      onlineStatus: { status: 'over_limit', activeBoards: 62, maxBoards: 50 },
    });
    expect(state.kind).toBe('licensed');
    expect(state.isEnterpriseUnlocked).toBe(true);
    expect(state.showPdfEvalFooter).toBe(false);
    expect(state.onlineStatus?.status).toBe('over_limit');
    expect(state.onlineStatus?.activeBoards).toBe(62);
  });

  it('never runs online heartbeat for Lifetime, offlineOnly, personal-free, or empty server URL', async () => {
    const { privateKey, publicJwk } = await createEphemeralTestKeypair();
    const ctx = { domainName: 'school.local', hasFleetPolicy: true, firstSeenEpochMs: BASE_NOW };
    const serverUrl = 'https://license.example.workers.dev';

    const datedToken = await signTestPayload(
      {
        v: 1,
        id: 'LIC-2026-DATED',
        org: 'Dated School',
        tier: 'school',
        maxBoards: 50,
        issuedAt: '2026-12-22',
        expiresAt: '2027-12-22',
      },
      privateKey,
    );
    const datedState = await evaluateLicenseState({
      licenseKey: datedToken,
      context: ctx,
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(shouldRunOnlineHeartbeat(datedState, serverUrl)).toBe(true);
    expect(shouldRunOnlineHeartbeat(datedState, '')).toBe(false);

    const lifetimeToken = await signTestPayload(
      {
        v: 1,
        id: 'LIC-2026-LIFE2',
        org: 'Lifetime Network',
        tier: 'network',
        maxBoards: 0,
        issuedAt: '2026-12-22',
        expiresAt: null,
      },
      privateKey,
    );
    const lifetimeState = await evaluateLicenseState({
      licenseKey: lifetimeToken,
      context: ctx,
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(shouldRunOnlineHeartbeat(lifetimeState, serverUrl)).toBe(false);

    const offlineToken = await signTestPayload(
      {
        v: 1,
        id: 'LIC-2026-AIRGAP',
        org: 'Airgapped Campus',
        tier: 'school',
        maxBoards: 40,
        issuedAt: '2026-12-22',
        expiresAt: '2027-12-22',
        offlineOnly: true,
      },
      privateKey,
    );
    const offlineState = await evaluateLicenseState({
      licenseKey: offlineToken,
      context: ctx,
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(offlineState.payload?.offlineOnly).toBe(true);
    expect(shouldRunOnlineHeartbeat(offlineState, serverUrl)).toBe(false);

    const personalState = await evaluateLicenseState({
      licenseKey: null,
      context: { domainName: null, hasFleetPolicy: false, firstSeenEpochMs: BASE_NOW },
      nowMs: BASE_NOW,
      publicJwk,
    });
    expect(shouldRunOnlineHeartbeat(personalState, serverUrl)).toBe(false);
  });
});
