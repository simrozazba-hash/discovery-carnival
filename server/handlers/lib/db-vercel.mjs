import fs from 'node:fs';
import path from 'node:path';
import { randomId } from './crypto.mjs';

export class DuplicateRegistrationError extends Error {
  constructor(message = 'This participant is already registered with this contact number.') {
    super(message);
    this.name = 'DuplicateRegistrationError';
  }
}

let sqliteDb = null;

function detectBackend() {
  return process.env.VERCEL === '1' ? 'vercel-blob' : 'sqlite';
}

function generateRegistrationCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < bytes.length; i++) suffix += chars[bytes[i] % chars.length];
  return `DC-2026-${suffix}`;
}

function validateConnectedBlobStore() {
  const storeId = process.env.BLOB_STORE_ID || '';
  if (storeId && !/^([A-Za-z0-9_-]+|store_[A-Za-z0-9_-]+)$/i.test(storeId)) {
    throw new Error('Vercel Blob: invalid BLOB_STORE_ID. Disconnect the old store and connect the private store again.');
  }
}

async function getVercelBlob(pathname) {
  validateConnectedBlobStore();
  const { get } = await import('@vercel/blob');
  try {
    const result = await get(pathname, { access: 'private', useCache: false });
    if (!result?.stream) return null;
    return { value: await new Response(result.stream).json(), etag: result.blob.etag };
  } catch (error) {
    if (
      error?.name === 'BlobNotFoundError' ||
      error?.status === 404 ||
      error?.statusCode === 404
    ) {
      return null;
    }
    throw error;
  }
}

async function putVercelBlob(pathname, value, { etag, allowOverwrite = true } = {}) {
  validateConnectedBlobStore();
  const { put } = await import('@vercel/blob');
  const options = {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite,
  };
  if (etag) options.ifMatch = etag;
  return put(pathname, JSON.stringify(value), options);
}

async function deleteVercelBlob(pathname) {
  const { del } = await import('@vercel/blob');
  await del(pathname);
}

async function listVercelBlobs(prefix) {
  const { list } = await import('@vercel/blob');
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix, limit: 1000, cursor });
    blobs.push(...page.blobs);
    cursor = page.cursor;
  } while (cursor);
  return blobs;
}

async function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = process.env.LOCAL_DB_PATH || path.resolve(process.cwd(), '.data', 'carnival.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS registrations (
      id TEXT PRIMARY KEY,
      registration_code TEXT NOT NULL UNIQUE,
      participant_name TEXT NOT NULL,
      age INTEGER NOT NULL DEFAULT 0,
      class_grade TEXT NOT NULL,
      father_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      normalized_phone TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      school_name TEXT NOT NULL,
      checked_in INTEGER NOT NULL DEFAULT 0,
      checked_in_at TEXT NULL,
      checked_in_by TEXT NULL,
      created_at TEXT NOT NULL,
      client_ip_hash TEXT NULL,
      UNIQUE (normalized_name, normalized_phone)
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL,
      target_id TEXT NULL,
      detail TEXT NOT NULL,
      ip_hash TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket_key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0
    );
  `);
  const columns = sqliteDb.prepare('PRAGMA table_info(registrations)').all();
  if (!columns.some((column) => column.name === 'age')) {
    sqliteDb.exec('ALTER TABLE registrations ADD COLUMN age INTEGER NOT NULL DEFAULT 0');
  }
  return sqliteDb;
}

function mapSqliteRow(row) {
  return {
    id: row.id,
    registrationCode: row.registration_code,
    participantName: row.participant_name,
    age: Number(row.age),
    classGrade: row.class_grade,
    fatherName: row.father_name,
    contactNumber: row.contact_number,
    normalizedPhone: row.normalized_phone,
    normalizedName: row.normalized_name,
    schoolName: row.school_name,
    checkedIn: row.checked_in === 1,
    checkedInAt: row.checked_in_at || null,
    checkedInBy: row.checked_in_by || null,
    createdAt: row.created_at,
  };
}

function uniquenessKey(normalizedName, normalizedPhone) {
  return `uniqueness_${Buffer.from(normalizedName, 'utf8').toString('hex')}_${normalizedPhone}`;
}

export const db = {
  getBackendName: detectBackend,

  async getAdminCredential(bootstrapHash = '') {
    if (detectBackend() === 'vercel-blob') {
      const key = 'admin/credentials.json';
      let stored = await getVercelBlob(key);
      if (!stored && bootstrapHash) {
        await putVercelBlob(key, { passwordHash: bootstrapHash, version: 1 }, { allowOverwrite: false }).catch(() => {});
        stored = await getVercelBlob(key);
      }
      return stored ? stored.value : null;
    }
    const sqlite = await getSqliteDb();
    if (bootstrapHash) {
      sqlite.prepare('INSERT INTO admin_credentials (id, password_hash, version, updated_at) VALUES (1, ?, 1, ?) ON CONFLICT (id) DO NOTHING').run(bootstrapHash, new Date().toISOString());
    }
    const row = sqlite.prepare('SELECT password_hash, version FROM admin_credentials WHERE id = 1').get();
    return row ? { passwordHash: row.password_hash, version: row.version } : null;
  },

  async resetAdminCredential(passwordHash) {
    if (detectBackend() === 'vercel-blob') {
      const key = 'admin/credentials.json';
      const stored = await getVercelBlob(key);
      if (stored?.value?.passwordHash === passwordHash) {
        return stored.value;
      }
      const version = stored ? Number(stored.value.version || 1) + 1 : 1;
      const credential = { passwordHash, version, updatedAt: new Date().toISOString() };
      await putVercelBlob(key, credential, stored ? { etag: stored.etag } : { allowOverwrite: false });
      return credential;
    }

    const sqlite = await getSqliteDb();
    const existing = sqlite.prepare('SELECT password_hash, version FROM admin_credentials WHERE id = 1').get();
    if (existing?.password_hash === passwordHash) {
      return { passwordHash: existing.password_hash, version: existing.version };
    }
    const version = existing ? Number(existing.version) + 1 : 1;
    sqlite.prepare(`INSERT INTO admin_credentials (id, password_hash, version, updated_at)
      VALUES (1, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET password_hash = excluded.password_hash,
        version = excluded.version,
        updated_at = excluded.updated_at`).run(passwordHash, version, new Date().toISOString());
    return { passwordHash, version };
  },

  async updateAdminPasswordHash(passwordHash, expectedVersion) {
    if (detectBackend() === 'vercel-blob') {
      const key = 'admin/credentials.json';
      const stored = await getVercelBlob(key);
      if (!stored || stored.value.version !== expectedVersion) return null;
      await putVercelBlob(key, { passwordHash, version: expectedVersion + 1, updatedAt: new Date().toISOString() }, { etag: stored.etag });
      return expectedVersion + 1;
    }
    const sqlite = await getSqliteDb();
    const result = sqlite.prepare('UPDATE admin_credentials SET password_hash = ?, version = version + 1, updated_at = ? WHERE id = 1 AND version = ?').run(passwordHash, new Date().toISOString(), expectedVersion);
    return result.changes === 0 ? null : expectedVersion + 1;
  },

  async createRegistration(data, clientIpHash = null) {
    const id = randomId();
    const registrationCode = generateRegistrationCode();
    const createdAt = new Date().toISOString();
    const record = {
      id,
      registrationCode,
      participantName: data.participantName,
      age: data.age,
      classGrade: data.classGrade,
      fatherName: data.fatherName,
      contactNumber: data.contactNumber,
      normalizedPhone: data.normalizedPhone,
      normalizedName: data.normalizedName,
      schoolName: data.schoolName,
      checkedIn: false,
      checkedInAt: null,
      checkedInBy: null,
      createdAt,
      clientIpHash,
    };

    if (detectBackend() === 'vercel-blob') {
      const uKey = `uniqueness/${uniquenessKey(data.normalizedName, data.normalizedPhone)}.json`;
      if (await getVercelBlob(uKey)) throw new DuplicateRegistrationError();
      await putVercelBlob(uKey, { id, registrationCode, createdAt }, { allowOverwrite: false });
      await putVercelBlob(`registrations/${id}.json`, record);
      await putVercelBlob(`codes/${registrationCode}.json`, { id });
      return record;
    }

    const sqlite = await getSqliteDb();
    try {
      sqlite.prepare(`INSERT INTO registrations (id, registration_code, participant_name, age, class_grade, father_name, contact_number, normalized_phone, normalized_name, school_name, created_at, client_ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, registrationCode, data.participantName, data.age, data.classGrade, data.fatherName, data.contactNumber, data.normalizedPhone, data.normalizedName, data.schoolName, createdAt, clientIpHash);
      return record;
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed')) throw new DuplicateRegistrationError();
      throw error;
    }
  },

  async findRegistrationByCodeAndLast4(registrationCode, last4) {
    if (detectBackend() === 'vercel-blob') {
      const codeRef = await getVercelBlob(`codes/${registrationCode}.json`);
      if (!codeRef?.value?.id) return null;
      const stored = await getVercelBlob(`registrations/${codeRef.value.id}.json`);
      const record = stored?.value || null;
      return record && record.normalizedPhone.endsWith(last4) ? record : null;
    }
    const sqlite = await getSqliteDb();
    const row = sqlite.prepare('SELECT * FROM registrations WHERE registration_code = ?').get(registrationCode);
    if (!row) return null;
    const record = mapSqliteRow(row);
    return record.normalizedPhone.endsWith(last4) ? record : null;
  },

  async listRegistrations({ search = '', classGrade = '', status = 'all' } = {}) {
    let rows = [];
    if (detectBackend() === 'vercel-blob') {
      const blobs = await listVercelBlobs('registrations/');
      const loaded = await Promise.all(blobs.map((blob) => getVercelBlob(blob.pathname)));
      rows = loaded.filter(Boolean).map((entry) => entry.value);
    } else {
      const sqlite = await getSqliteDb();
      rows = sqlite.prepare('SELECT * FROM registrations ORDER BY created_at DESC').all().map(mapSqliteRow);
    }
    const q = search.trim().toLowerCase();
    return rows.filter((record) => {
      if (classGrade && classGrade !== 'all' && record.classGrade !== classGrade) return false;
      if (status === 'checked_in' && !record.checkedIn) return false;
      if (status === 'pending' && record.checkedIn) return false;
      if (q) {
        const hay = `${record.registrationCode} ${record.participantName} ${record.age || ''} ${record.fatherName} ${record.contactNumber} ${record.normalizedPhone} ${record.schoolName} ${record.classGrade}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  },

  async setCheckInStatus(id, checkedIn, actor) {
    const now = checkedIn ? new Date().toISOString() : null;
    if (detectBackend() === 'vercel-blob') {
      const key = `registrations/${id}.json`;
      const stored = await getVercelBlob(key);
      if (!stored) return null;
      const updated = { ...stored.value, checkedIn: Boolean(checkedIn), checkedInAt: now, checkedInBy: checkedIn ? actor : null };
      await putVercelBlob(key, updated, { etag: stored.etag });
      return updated;
    }
    const sqlite = await getSqliteDb();
    sqlite.prepare('UPDATE registrations SET checked_in = ?, checked_in_at = ?, checked_in_by = ? WHERE id = ?').run(checkedIn ? 1 : 0, now, checkedIn ? actor : null, id);
    const row = sqlite.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
    return row ? mapSqliteRow(row) : null;
  },

  async deleteRegistration(id) {
    if (detectBackend() === 'vercel-blob') {
      const key = `registrations/${id}.json`;
      const stored = await getVercelBlob(key);
      if (!stored) return null;
      await deleteVercelBlob(key);
      await deleteVercelBlob(`codes/${stored.value.registrationCode}.json`);
      await deleteVercelBlob(`uniqueness/${uniquenessKey(stored.value.normalizedName, stored.value.normalizedPhone)}.json`);
      return stored.value;
    }
    const sqlite = await getSqliteDb();
    const existing = sqlite.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
    if (!existing) return null;
    sqlite.prepare('DELETE FROM registrations WHERE id = ?').run(id);
    return mapSqliteRow(existing);
  },

  async logAudit({ eventType, actor, targetId = null, detail, ipHash = null }) {
    const record = { id: randomId(), eventType, actor, targetId, detail, ipHash, createdAt: new Date().toISOString() };
    if (detectBackend() === 'vercel-blob') {
      await putVercelBlob(`audit/${record.createdAt.replace(/[:.]/g, '-')}_${record.id}.json`, record);
      return;
    }
    const sqlite = await getSqliteDb();
    sqlite.prepare('INSERT INTO audit_logs (id, event_type, actor, target_id, detail, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(record.id, record.eventType, record.actor, record.targetId, record.detail, record.ipHash, record.createdAt);
  },

  async listAuditLogs(limit = 50) {
    if (detectBackend() === 'vercel-blob') {
      const blobs = await listVercelBlobs('audit/');
      const loaded = await Promise.all(blobs.map((blob) => getVercelBlob(blob.pathname)));
      return loaded.filter(Boolean).map((entry) => entry.value).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, limit);
    }
    const sqlite = await getSqliteDb();
    return sqlite.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?').all(limit).map((row) => ({ id: row.id, eventType: row.event_type, actor: row.actor, targetId: row.target_id, detail: row.detail, createdAt: row.created_at }));
  },

  async checkAndIncrementRateLimit(bucketKey, { maxAttempts, windowMs, lockoutMs }) {
    const now = Date.now();
    const evaluate = (entry) => {
      if (entry?.lockedUntil > now) return { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000), entry };
      if (!entry || now - entry.windowStart > windowMs) return { allowed: true, next: { attempts: 1, windowStart: now, lockedUntil: 0 } };
      const attempts = entry.attempts + 1;
      if (attempts > maxAttempts) return { allowed: false, retryAfterSec: Math.ceil(lockoutMs / 1000), next: { attempts, windowStart: entry.windowStart, lockedUntil: now + lockoutMs } };
      return { allowed: true, next: { attempts, windowStart: entry.windowStart, lockedUntil: 0 } };
    };

    if (detectBackend() === 'vercel-blob') {
      const key = `ratelimit/${bucketKey}.json`;
      const stored = await getVercelBlob(key);
      const result = evaluate(stored?.value || null);
      if (result.next) await putVercelBlob(key, result.next, stored ? { etag: stored.etag } : { allowOverwrite: false });
      return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
    }

    const sqlite = await getSqliteDb();
    const row = sqlite.prepare('SELECT * FROM rate_limits WHERE bucket_key = ?').get(bucketKey);
    const result = evaluate(row ? { attempts: row.attempts, windowStart: row.window_start, lockedUntil: row.locked_until } : null);
    if (result.next) sqlite.prepare('INSERT INTO rate_limits (bucket_key, attempts, window_start, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(bucket_key) DO UPDATE SET attempts=excluded.attempts, window_start=excluded.window_start, locked_until=excluded.locked_until').run(bucketKey, result.next.attempts, result.next.windowStart, result.next.lockedUntil);
    return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
  },

  async clearRateLimit(bucketKey) {
    if (detectBackend() === 'vercel-blob') {
      await deleteVercelBlob(`ratelimit/${bucketKey}.json`);
    } else {
      const sqlite = await getSqliteDb();
      sqlite.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').run(bucketKey);
    }
  },

  async checkHealth() {
    const started = Date.now();
    const all = await this.listRegistrations();
    const checkedInCount = all.filter((record) => record.checkedIn).length;
    return {
      ok: true,
      backend: detectBackend(),
      latencyMs: Date.now() - started,
      totalRegistrations: all.length,
      checkedInCount,
      pendingCount: all.length - checkedInCount,
      schemaVerified: true,
      storageNote: detectBackend() === 'vercel-blob' ? 'Connected to private Vercel Blob storage.' : 'Connected to local SQLite (.data/carnival.db) for development/testing.',
    };
  },

  async closeForTests() {
    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
  },
};
