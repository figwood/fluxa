/**
 * Web Crypto helpers for Cloudflare Workers (zero Node.js crypto dependency).
 * Uses AES-GCM for encrypting sensitive config values stored in D1.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const trimmed = secret.trim();
  let raw: Uint8Array | null = null;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) && trimmed.length % 4 === 0) {
    try {
      const decoded = base64ToBytes(trimmed);
      if (decoded.byteLength === 16 || decoded.byteLength === 24 || decoded.byteLength === 32) {
        raw = decoded;
      }
    } catch {
      raw = null;
    }
  }
  if (!raw) {
    raw = new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(trimmed)));
  }
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string, secretBase64: string): Promise<string> {
  const key = await importAesKey(secretBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(plaintext),
  );
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(payload: string, secretBase64: string): Promise<string> {
  const [ivB64, ctB64] = payload.split('.');
  if (!ivB64 || !ctB64) {
    throw new Error('Invalid encrypted payload format');
  }
  const key = await importAesKey(secretBase64);
  const iv = base64ToBytes(ivB64);
  const ct = base64ToBytes(ctB64);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return textDecoder.decode(plaintext);
}

/**
 * Constant-time string comparison using Web Crypto digests to avoid timing leaks.
 */
export async function timingSafeEqualString(a: string, b: string): Promise<boolean> {
  const digestA = new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(a)));
  const digestB = new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(b)));
  if (digestA.length !== digestB.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < digestA.length; i++) {
    diff |= (digestA[i] ?? 0) ^ (digestB[i] ?? 0);
  }
  return diff === 0;
}
