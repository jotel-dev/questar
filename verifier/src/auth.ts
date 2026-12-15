import { createHash } from 'node:crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';

export const NONCE_TTL_MS = 5 * 60 * 1000;
const STELLAR_SIGNED_MESSAGE_PREFIX = 'Stellar Signed Message:\n';

/**
 * Builds the canonical domain-separated challenge signed by a player before scoring.
 */
export function buildVerifyMessage(questId: string, nonce: string): string {
  return `questar:verify:${questId}:${nonce}`;
}

/**
 * Computes the SEP-0043 message digest (`sha256("Stellar Signed Message:\n" || message)`)
 * signed by Freighter and `@creit.tech/stellar-wallets-kit`'s `signMessage`.
 */
export function hashSep43Message(message: string): Buffer {
  return createHash('sha256')
    .update(STELLAR_SIGNED_MESSAGE_PREFIX, 'utf8')
    .update(message, 'utf8')
    .digest();
}

/**
 * Decodes a 64-byte Ed25519 signature encoded as base64 (SEP-0043) or 128-char hex.
 */
export function decodeSignature(signature: string): Buffer | null {
  const trimmed = signature.trim();
  if (!trimmed) return null;

  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  // Standard or URL-safe base64.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    return null;
  }

  const buf = Buffer.from(trimmed, 'base64');
  return buf.length === 64 ? buf : null;
}

/**
 * Verifies an Ed25519 player signature over `message` against `playerAddress` (`G...`).
 *
 * Accepts both:
 * 1. SEP-0043 wallet `signMessage` signatures (`ed25519_sign(sha256("Stellar Signed Message:\n" || message))`), and
 * 2. Direct Ed25519 signatures over UTF-8 `message` bytes.
 */
export function verifyPlayerSignature(
  playerAddress: string,
  message: string,
  signature: string,
): boolean {
  if (!StrKey.isValidEd25519PublicKey(playerAddress)) {
    return false;
  }

  const sigBytes = decodeSignature(signature);
  if (!sigBytes) {
    return false;
  }

  const keypair = Keypair.fromPublicKey(playerAddress);
  const sep43Digest = hashSep43Message(message);
  if (keypair.verify(sep43Digest, sigBytes)) {
    return true;
  }

  const rawBytes = Buffer.from(message, 'utf8');
  return keypair.verify(rawBytes, sigBytes);
}
