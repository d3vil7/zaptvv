// YTCH video ID XOR cipher + Web Crypto password & token utilities for Cloudflare Workers

export const YTCH_CIPHER_KEY = "6X93>._R`a]<W&UVrZ+fuX1Q";

const YTCH_XOR_BYTE = Array.from(YTCH_CIPHER_KEY)
  .map((ch) => ch.charCodeAt(0))
  .reduce((acc, code) => acc ^ code, 0); // 0x43 (67)

export function encodeYtchVideoId(videoId: string): string {
  let hex = "";
  for (let i = 0; i < videoId.length; i++) {
    const xored = videoId.charCodeAt(i) ^ YTCH_XOR_BYTE;
    hex += xored.toString(16).padStart(2, "0");
  }
  return hex;
}

export function decodeYtchVideoId(encoded: string): string {
  if (/^[0-9a-fA-F]{22}$/.test(encoded)) {
    const bytes = encoded.match(/.{1,2}/g) || [];
    return bytes
      .map((b) => String.fromCharCode(parseInt(b, 16) ^ YTCH_XOR_BYTE))
      .join("");
  }
  return encoded;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function generateInviteCode(): string {
  return crypto.randomUUID().toUpperCase();
}

const PBKDF2_ITERATIONS = 50_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 500_000) {
    return false;
  }
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  const actual = new Uint8Array(bits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}
