/**
 * Browser-side SHA-256 commitment helpers matching the Soroban contract's
 * `sha256(answers || salt)` verification (`contracts/questar/src/lib.rs`).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function utf8ToBytes(value: string): Uint8Array {
  return textEncoder.encode(value);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

/**
 * Encodes an array of answer labels (e.g. `["A", "C", "B"]`) into canonical CSV UTF-8 bytes.
 */
export function encodeAnswerKey(answers: string[]): Uint8Array {
  const canonical = answers.map((a) => a.trim().toUpperCase()).join(',');
  return utf8ToBytes(canonical);
}

/**
 * Computes `sha256(answers || salt)` using Web Crypto (`crypto.subtle.digest`).
 */
export async function computeAnswerCommit(
  answers: Uint8Array | string,
  salt: Uint8Array | string,
): Promise<Uint8Array> {
  const answerBytes =
    typeof answers === 'string' ? utf8ToBytes(answers) : answers;
  const saltBytes = typeof salt === 'string' ? utf8ToBytes(salt) : salt;

  const preimage = new Uint8Array(answerBytes.length + saltBytes.length);
  preimage.set(answerBytes, 0);
  preimage.set(saltBytes, answerBytes.length);

  const digest = await globalThis.crypto.subtle.digest('SHA-256', preimage);
  return new Uint8Array(digest);
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function generateRandomSalt(byteLength = 16): string {
  const buf = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}
