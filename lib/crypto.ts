import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const APP_KEY_SALT = "chronotek-live-command-map.session.v1";

type GlobalKeyStore = typeof globalThis & { __clcmEncryptionKey?: Buffer };

function decodeEnvKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const decoded = Buffer.from(trimmed, "base64");
    if (decoded.length === 32) return decoded;
  } catch {
    // Fall through to hashing arbitrary key material.
  }
  return createHash("sha256").update(trimmed).digest();
}

function stableEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function deriveDeploymentEncryptionKey(): Buffer {
  const material = [
    APP_KEY_SALT,
    stableEnv("VERCEL_PROJECT_ID"),
    stableEnv("VERCEL_ORG_ID"),
    stableEnv("VERCEL_DEPLOYMENT_ID"),
    stableEnv("VERCEL_PROJECT_PRODUCTION_URL"),
    stableEnv("APP_ORIGIN"),
    stableEnv("VITE_PUBLIC_HOSTNAME"),
    stableEnv("PUBLIC_HOSTNAME"),
    stableEnv("PUBLIC_APP_HOST"),
  ].join("|");
  return createHash("sha256").update(material).digest();
}

export function resetEncryptionKeyCache(): void {
  const store = globalThis as GlobalKeyStore;
  delete store.__clcmEncryptionKey;
}

export function getEncryptionKey(): Buffer {
  const store = globalThis as GlobalKeyStore;
  if (store.__clcmEncryptionKey) return store.__clcmEncryptionKey;

  const fromEnv = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  store.__clcmEncryptionKey = fromEnv ? decodeEnvKey(fromEnv) : deriveDeploymentEncryptionKey();
  return store.__clcmEncryptionKey;
}

export function sealJson(value: unknown): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const plaintext = deflateRawSync(Buffer.from(JSON.stringify(value), "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString("base64url");
}

function decodeSealedPayload(plaintext: Buffer): unknown {
  try {
    return JSON.parse(inflateRawSync(plaintext).toString("utf8"));
  } catch {
    return JSON.parse(plaintext.toString("utf8"));
  }
}

export function openJson<T>(sealed: string): T | null {
  try {
    const packed = Buffer.from(sealed, "base64url");
    if (packed.length < IV_LENGTH + TAG_LENGTH + 1) return null;
    const iv = packed.subarray(0, IV_LENGTH);
    const tag = packed.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const ciphertext = packed.subarray(IV_LENGTH + TAG_LENGTH);
    const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decodeSealedPayload(plaintext) as T;
  } catch {
    return null;
  }
}

export function randomUrlToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}
