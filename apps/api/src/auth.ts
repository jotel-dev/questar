import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { CHALLENGE_TTL_SECONDS, SESSION_TTL_SECONDS } from './config.js';
import type { Database } from './db.js';

export const SEP53_PREFIX = 'Stellar Signed Message:\n';

export interface ChallengeRecord {
  nonce: string;
  address: string;
  message: string;
  issuedAt: number;
  expiresAt: number;
}

export interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
  v: 1;
}

export function isValidStellarAddress(address: unknown): address is string {
  return typeof address === 'string' && StrKey.isValidEd25519PublicKey(address);
}

export function buildChallengeMessage(
  address: string,
  nonce: string,
  issuedAt: number,
  expiresAt: number,
): string {
  return [
    'Questar Session Authentication',
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(issuedAt * 1000).toISOString()}`,
    `Expires At: ${new Date(expiresAt * 1000).toISOString()}`,
  ].join('\n');
}

export function computeSep53Digest(message: string): Buffer {
  return createHash('sha256')
    .update(Buffer.concat([Buffer.from(SEP53_PREFIX, 'utf8'), Buffer.from(message, 'utf8')]))
    .digest();
}

function decodeSignatureBytes(signature: string): Buffer | null {
  const trimmed = signature.trim();
  if (!trimmed) return null;

  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  try {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === 64) {
      return buf;
    }
    // Some Freighter / Varial extension versions return a Buffer of base64 ASCII that gets base64-encoded once more.
    const nested = Buffer.from(buf.toString('utf8').trim(), 'base64');
    return nested.length === 64 ? nested : null;
  } catch {
    return null;
  }
}

/**
 * Verifies a Freighter SEP-53 Ed25519 message signature (`sha256("Stellar Signed Message:\n" || message)`).
 */
export function verifySep53Signature(address: string, message: string, signature: string): boolean {
  if (!isValidStellarAddress(address)) return false;
  const sigBytes = decodeSignatureBytes(signature);
  if (!sigBytes) return false;

  try {
    const keypair = Keypair.fromPublicKey(address);
    const digest = computeSep53Digest(message);
    return keypair.verify(digest, sigBytes);
  } catch {
    return false;
  }
}

/**
 * Helper used in tests and CLI tools to produce a valid SEP-53 base64 signature for a Stellar Keypair.
 */
export function signSep53Message(keypair: Keypair, message: string): string {
  const digest = computeSep53Digest(message);
  return Buffer.from(keypair.sign(digest)).toString('base64');
}

export async function issueChallenge(
  db: Database,
  address: string,
  nowSec: number,
): Promise<ChallengeRecord> {
  const nonce = randomBytes(24).toString('hex');
  const issuedAt = nowSec;
  const expiresAt = nowSec + CHALLENGE_TTL_SECONDS;
  const message = buildChallengeMessage(address, nonce, issuedAt, expiresAt);

  // Best-effort cleanup of expired unconsumed challenges.
  await db.query('DELETE FROM auth_challenges WHERE expires_at < $1', [nowSec - 60]);

  await db.query(
    `INSERT INTO auth_challenges (nonce, address, message, issued_at, expires_at, consumed_at)
     VALUES ($1, $2, $3, $4, $5, NULL)`,
    [nonce, address, message, issuedAt, expiresAt],
  );

  return { nonce, address, message, issuedAt, expiresAt };
}

/**
 * Verifies the challenge signature and atomically marks the single-use nonce as consumed.
 * Returns null if the nonce is unknown, expired, belongs to another address, already consumed,
 * or if the SEP-53 signature does not verify.
 */
export async function consumeChallengeAndVerify(
  db: Database,
  address: string,
  nonce: string,
  signature: string,
  nowSec: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const existing = await db.query<{
    nonce: string;
    address: string;
    message: string;
    expires_at: string | number;
    consumed_at: string | number | null;
  }>(
    `SELECT nonce, address, message, expires_at, consumed_at
     FROM auth_challenges
     WHERE nonce = $1`,
    [nonce],
  );

  const row = existing.rows[0];
  if (!row) {
    return { ok: false, reason: 'Unknown challenge nonce' };
  }
  if (row.address !== address) {
    return { ok: false, reason: 'Challenge address mismatch' };
  }
  if (row.consumed_at !== null) {
    return { ok: false, reason: 'Challenge nonce already used' };
  }
  const expiresAt = Number(row.expires_at);
  if (nowSec > expiresAt) {
    return { ok: false, reason: 'Challenge expired' };
  }

  // Verify signature before consuming so random wrong-signature spam cannot burn another request,
  // then atomically consume with conditional UPDATE to prevent concurrent replay.
  if (!verifySep53Signature(address, row.message, signature)) {
    return { ok: false, reason: 'Invalid SEP-53 signature' };
  }

  const consumed = await db.query<{ nonce: string }>(
    `UPDATE auth_challenges
     SET consumed_at = $1
     WHERE nonce = $2
       AND address = $3
       AND consumed_at IS NULL
       AND expires_at >= $1
     RETURNING nonce`,
    [nowSec, nonce, address],
  );

  if (consumed.rows.length === 0) {
    return { ok: false, reason: 'Challenge nonce already used or expired' };
  }

  return { ok: true };
}

export function createSessionToken(
  address: string,
  secret: string,
  nowSec: number,
  ttlSeconds: number = SESSION_TTL_SECONDS,
): { token: string; expiresAt: number } {
  const payload: SessionPayload = {
    sub: address,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
    v: 1,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encodedPayload, 'utf8').digest('base64url');
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt: payload.exp,
  };
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowSec: number,
): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSigBuf = createHmac('sha256', secret).update(encodedPayload, 'utf8').digest();
  let providedSigBuf: Buffer;
  try {
    providedSigBuf = Buffer.from(providedSig, 'base64url');
  } catch {
    return null;
  }

  if (
    expectedSigBuf.length !== providedSigBuf.length ||
    !timingSafeEqual(expectedSigBuf, providedSigBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<SessionPayload>;
    if (
      parsed.v !== 1 ||
      !isValidStellarAddress(parsed.sub) ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (nowSec >= parsed.exp) {
      return null;
    }
    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || null;
}
