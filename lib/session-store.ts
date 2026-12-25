import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_SESSION_STORE_DIRNAME, SESSION_MAX_AGE_SECONDS } from "./constants";

type StoredSessionRecord = {
  sealed: string;
  expiresAt: number;
};

type MemoryEntry = {
  sealed: string;
  expiresAt: number;
};

type GlobalSessionStore = typeof globalThis & {
  __clcmSessionCache?: Map<string, MemoryEntry>;
};

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

function memoryCache(): Map<string, MemoryEntry> {
  const store = globalThis as GlobalSessionStore;
  if (!store.__clcmSessionCache) {
    store.__clcmSessionCache = new Map();
  }
  return store.__clcmSessionCache;
}

export function getSessionStoreDir(): string {
  const configured = process.env.SESSION_STORE_DIR?.trim();
  if (configured) return configured;
  return path.join(os.tmpdir(), DEFAULT_SESSION_STORE_DIRNAME);
}

export function hashSessionId(sessionId: string): string {
  return createHash("sha256").update(sessionId).digest("hex");
}

function sessionFilePath(sessionId: string): string {
  return path.join(getSessionStoreDir(), hashSessionId(sessionId));
}

function ensureStoreDir(): string {
  const dir = getSessionStoreDir();
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  try {
    fs.chmodSync(dir, DIR_MODE);
  } catch {
    // Best-effort on filesystems that ignore POSIX modes.
  }
  return dir;
}

function isExpired(expiresAt: number, now = Date.now()): boolean {
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

function parseRecord(raw: string): StoredSessionRecord | null {
  try {
    const value = JSON.parse(raw) as { sealed?: unknown; expiresAt?: unknown };
    if (typeof value.sealed !== "string" || !value.sealed) return null;
    if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) return null;
    return { sealed: value.sealed, expiresAt: value.expiresAt };
  } catch {
    return null;
  }
}

function readDiskRecord(sessionId: string): StoredSessionRecord | null {
  const filePath = sessionFilePath(sessionId);
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const record = parseRecord(raw);
    if (!record || isExpired(record.expiresAt)) {
      deleteDiskRecord(sessionId);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

function deleteDiskRecord(sessionId: string): void {
  try {
    fs.unlinkSync(sessionFilePath(sessionId));
  } catch {
    // Missing files are already gone.
  }
}

function writeDiskRecord(sessionId: string, record: StoredSessionRecord): void {
  const dir = ensureStoreDir();
  const dest = path.join(dir, hashSessionId(sessionId));
  const tmp = path.join(
    dir,
    `${hashSessionId(sessionId)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  const payload = JSON.stringify({ sealed: record.sealed, expiresAt: record.expiresAt });
  fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: FILE_MODE });
  try {
    fs.chmodSync(tmp, FILE_MODE);
  } catch {
    // Best-effort on filesystems that ignore POSIX modes.
  }
  fs.renameSync(tmp, dest);
  try {
    fs.chmodSync(dest, FILE_MODE);
  } catch {
    // Best-effort on filesystems that ignore POSIX modes.
  }
}

export function pruneExpiredSessions(now = Date.now()): void {
  const cache = memoryCache();
  for (const [key, entry] of cache) {
    if (isExpired(entry.expiresAt, now)) cache.delete(key);
  }

  const dir = getSessionStoreDir();
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }

  for (const name of names) {
    if (name.endsWith(".tmp")) {
      try {
        fs.unlinkSync(path.join(dir, name));
      } catch {
        // Ignore races with concurrent writers.
      }
      continue;
    }
    const filePath = path.join(dir, name);
    try {
      const record = parseRecord(fs.readFileSync(filePath, "utf8"));
      if (!record || isExpired(record.expiresAt, now)) {
        fs.unlinkSync(filePath);
        cache.delete(name);
      }
    } catch {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore unreadable leftovers.
      }
      cache.delete(name);
    }
  }
}

export function saveSealedSession(sessionId: string, sealed: string, now = Date.now()): void {
  pruneExpiredSessions(now);
  const record: StoredSessionRecord = {
    sealed,
    expiresAt: now + SESSION_MAX_AGE_SECONDS * 1000,
  };
  memoryCache().set(hashSessionId(sessionId), record);
  writeDiskRecord(sessionId, record);
}

export function loadSealedSession(sessionId: string, now = Date.now()): string | null {
  pruneExpiredSessions(now);
  const key = hashSessionId(sessionId);
  const cached = memoryCache().get(key);
  if (cached) {
    if (isExpired(cached.expiresAt, now)) {
      memoryCache().delete(key);
      deleteDiskRecord(sessionId);
      return null;
    }
    return cached.sealed;
  }

  const record = readDiskRecord(sessionId);
  if (!record) return null;
  memoryCache().set(key, record);
  return record.sealed;
}

export function deleteStoredSession(sessionId: string): void {
  memoryCache().delete(hashSessionId(sessionId));
  deleteDiskRecord(sessionId);
}

export function resetSessionMemoryCache(): void {
  const store = globalThis as GlobalSessionStore;
  store.__clcmSessionCache = new Map();
}

export function storedSessionExistsOnDisk(sessionId: string): boolean {
  return fs.existsSync(sessionFilePath(sessionId));
}

export function storedSessionExistsInMemory(sessionId: string): boolean {
  return memoryCache().has(hashSessionId(sessionId));
}
