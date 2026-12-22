#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_KEY_PATH = path.join(os.homedir(), '.config', 'opennote-licensing', 'private.pem');
const VALID_TIERS = new Set(['school', 'network', 'oem']);

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function fromBase64Url(str) {
  return Buffer.from(str, 'base64url');
}

function derivePublicKeyFromPrivatePem(privatePem) {
  const privKey = crypto.createPrivateKey(privatePem);
  return crypto.createPublicKey(privKey);
}

function verifyTokenWithPublicKey(token, pubKey) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'ON1') {
    throw new Error('Invalid token format (expected ON1.<payload>.<sig>)');
  }
  const sig = fromBase64Url(parts[2]);
  if (sig.length !== 64) {
    throw new Error(`Invalid signature length (${sig.length}, expected 64)`);
  }
  const msg = Buffer.from(`ON1.${parts[1]}`, 'utf8');
  const ok = crypto.verify('sha256', msg, { key: pubKey, dsaEncoding: 'ieee-p1363' }, sig);
  if (!ok) {
    throw new Error('Cryptographic signature verification failed');
  }
  const payload = JSON.parse(fromBase64Url(parts[1]).toString('utf8'));
  return payload;
}

function cmdInit(flags) {
  const outPath = path.resolve(flags.out || DEFAULT_KEY_PATH);
  if (fs.existsSync(outPath) && !flags.force) {
    console.error(`Refusing to overwrite existing private key at: ${outPath}`);
    console.error('Pass --force to overwrite (WARNING: invalidates previously issued keys).');
    process.exit(1);
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });

  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwkFull = publicKey.export({ format: 'jwk' });
  const pubJwk = {
    kty: pubJwkFull.kty,
    crv: pubJwkFull.crv,
    x: pubJwkFull.x,
    y: pubJwkFull.y,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(outPath, privPem, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(outPath, 0o600);

  console.log(`Private key written (chmod 600): ${outPath}`);
  console.log('Embed this Public JWK in src/licensing/license.ts:');
  console.log(JSON.stringify(pubJwk, null, 2));
}

function cmdIssue(flags) {
  const keyPath = path.resolve(flags.key || DEFAULT_KEY_PATH);
  if (!fs.existsSync(keyPath)) {
    console.error(`Private key not found at ${keyPath}. Run "node scripts/keygen.mjs init" first.`);
    process.exit(1);
  }

  const org = String(flags.org || '').trim();
  const tier = String(flags.tier || 'school').trim().toLowerCase();
  const boardsRaw = flags.boards !== undefined ? Number(flags.boards) : tier === 'school' ? 50 : 0;
  const expiresRaw = String(flags.expires || '').trim();

  if (!org) {
    console.error('Missing required --org "<Organization Name>"');
    process.exit(1);
  }
  if (!VALID_TIERS.has(tier)) {
    console.error(`Invalid --tier "${tier}". Allowed: school, network, oem`);
    process.exit(1);
  }
  if (!Number.isInteger(boardsRaw) || boardsRaw < 0) {
    console.error(`Invalid --boards "${flags.boards}". Must be a non-negative integer (0 = unlimited).`);
    process.exit(1);
  }

  let expiresAt = null;
  if (!expiresRaw) {
    const nextYear = new Date();
    nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
    expiresAt = nextYear.toISOString().slice(0, 10);
  } else if (expiresRaw.toLowerCase() === 'lifetime') {
    expiresAt = null;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(expiresRaw)) {
    expiresAt = expiresRaw;
  } else {
    console.error(`Invalid --expires "${expiresRaw}". Use YYYY-MM-DD or lifetime.`);
    process.exit(1);
  }

  const id =
    String(flags.id || '').trim() ||
    `LIC-${new Date().toISOString().slice(0, 4)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const payload = {
    v: 1,
    id,
    org,
    tier,
    maxBoards: boardsRaw,
    issuedAt: new Date().toISOString().slice(0, 10),
    expiresAt,
    ...(flags.offline ? { offlineOnly: true } : {}),
  };

  const privatePem = fs.readFileSync(keyPath, 'utf8');
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const msg = Buffer.from(`ON1.${payloadB64}`, 'utf8');
  const sig = crypto.sign('sha256', msg, {
    key: privatePem,
    dsaEncoding: 'ieee-p1363',
  });
  const token = `ON1.${payloadB64}.${toBase64Url(sig)}`;

  // Self-verify immediately
  const pubKey = derivePublicKeyFromPrivatePem(privatePem);
  verifyTokenWithPublicKey(token, pubKey);

  if (flags.json) {
    console.log(JSON.stringify({ token, payload }, null, 2));
    return;
  }

  console.log('\n=== OpenNote Signed License Key ===');
  console.log(token);
  console.log('\n=== Decoded Payload ===');
  console.log(JSON.stringify(payload, null, 2));
  console.log('\n=== C:\\ProgramData\\OpenNote\\policy.json ===');
  console.log(
    JSON.stringify(
      {
        licenseKey: token,
        defaultLang: 'ro',
        defaultTheme: 'chalk-green',
        disableAutoUpdate: false,
      },
      null,
      2,
    ),
  );
}

function cmdVerify(positional, flags) {
  const token = positional[0];
  if (!token) {
    console.error('Usage: node scripts/keygen.mjs verify <ON1.token> [--key <private.pem> | --jwk <json>]');
    process.exit(1);
  }

  let pubKey;
  if (flags.jwk) {
    pubKey = crypto.createPublicKey({ key: JSON.parse(flags.jwk), format: 'jwk' });
  } else {
    const keyPath = path.resolve(flags.key || DEFAULT_KEY_PATH);
    if (!fs.existsSync(keyPath)) {
      console.error(`Private key not found at ${keyPath}. Pass --key or --jwk.`);
      process.exit(1);
    }
    pubKey = derivePublicKeyFromPrivatePem(fs.readFileSync(keyPath, 'utf8'));
  }

  try {
    const payload = verifyTokenWithPublicKey(token, pubKey);
    console.log('VALID_SIGNATURE');
    console.log(JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error(`INVALID: ${err.message}`);
    process.exit(1);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const { flags, positional } = parseArgs(rest);

if (cmd === 'init') {
  cmdInit(flags);
} else if (cmd === 'issue') {
  cmdIssue(flags);
} else if (cmd === 'verify') {
  cmdVerify(positional, flags);
} else {
  console.log(`OpenNote Offline ECDSA P-256 License Keygen

Commands:
  node scripts/keygen.mjs init [--out <path>] [--force]
  node scripts/keygen.mjs issue --org "<Name>" --tier <school|network|oem> [--boards <N>] [--expires <YYYY-MM-DD|lifetime>] [--id <ID>] [--offline]
  node scripts/keygen.mjs verify <ON1.token> [--key <path> | --jwk <json>]`);
  process.exit(cmd ? 1 : 0);
}
