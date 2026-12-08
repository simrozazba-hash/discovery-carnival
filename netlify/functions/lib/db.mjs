import fs from 'node:fs';
import path from 'node:path';
import { randomId } from './crypto.mjs';

export class DuplicateRegistrationError extends Error {
  constructor(message = 'This participant is already registered with this contact number.') {
    super(message);
    this.name = 'DuplicateRegistrationError';
    this.statusCode = 409;
  }
}

let pgPool = null;
let pgInitialized = false;
let sqliteDb = null;

function detectBackend() {
  if (process.env.DATABASE_URL) return 'postgresql';
  if (process.env.NETLIFY === 'true' || process.env.NETLIFY_BLOBS_CONTEXT) return 'netlify-blobs';
  if (process.env.VERCEL === '1') return 'vercel-blob';
  return 'sqlite';
}

function generateRegistrationCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 6; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `DC-2026-${suffix}`;
}

// ============================================================================
// PostgreSQL Backend
// ============================================================================
async function getPgPool() {
  if (!pgPool) {
    const { Pool } = await import('pg');
    const useSsl =
      process.env.DB_SSL !== 'false' &&
      !process.env.DATABASE_URL.includes('localhost') &&
      !process.env.DATABASE_URL.includes('127.0.0.1');
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 5,
      idleTimeoutMillis: 15000,
    });
  }

  if (!pgInitialized) {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS registrations (
        id UUID PRIMARY KEY,
        registration_code VARCHAR(32) NOT NULL UNIQUE,
        participant_name VARCHAR(100) NOT NULL,
        age SMALLINT NOT NULL DEFAULT 0,
        class_grade VARCHAR(40) NOT NULL,
        father_name VARCHAR(100) NOT NULL,
        contact_number VARCHAR(16) NOT NULL,
        normalized_phone VARCHAR(10) NOT NULL,
        normalized_name VARCHAR(100) NOT NULL,
        school_name VARCHAR(140) NOT NULL,
        checked_in BOOLEAN NOT NULL DEFAULT FALSE,
        checked_in_at TIMESTAMPTZ NULL,
        checked_in_by VARCHAR(64) NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        client_ip_hash VARCHAR(64) NULL,
        CONSTRAINT uq_participant_phone UNIQUE (normalized_name, normalized_phone)
      );
      ALTER TABLE registrations ADD COLUMN IF NOT EXISTS age SMALLINT NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS idx_registrations_created_at ON registrations (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_registrations_code ON registrations (registration_code);
      CREATE INDEX IF NOT EXISTS idx_registrations_phone ON registrations (normalized_phone);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY,
        event_type VARCHAR(48) NOT NULL,
        actor VARCHAR(64) NOT NULL,
        target_id VARCHAR(64) NULL,
        detail TEXT NOT NULL,
        ip_hash VARCHAR(64) NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);

      CREATE TABLE IF NOT EXISTS admin_credentials (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS rate_limits (
        bucket_key VARCHAR(128) PRIMARY KEY,
        attempts INTEGER NOT NULL DEFAULT 0,
        window_start BIGINT NOT NULL,
        locked_until BIGINT NOT NULL DEFAULT 0
      );
    `);
    pgInitialized = true;
  }

  return pgPool;
}

function mapPgRow(row) {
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
    checkedIn: Boolean(row.checked_in),
    checkedInAt: row.checked_in_at ? new Date(row.checked_in_at).toISOString() : null,
    checkedInBy: row.checked_in_by || null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

// ============================================================================
// Local SQLite Backend (Node 24 built-in node:sqlite)
// ============================================================================
async function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath =
    process.env.LOCAL_DB_PATH || path.resolve(process.cwd(), '.data', 'carnival.db');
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

    CREATE INDEX IF NOT EXISTS idx_sqlite_reg_created ON registrations (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sqlite_reg_code ON registrations (registration_code);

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
  const registrationColumns = sqliteDb.prepare('PRAGMA table_info(registrations)').all();
  if (!registrationColumns.some((column) => column.name === 'age')) {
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

// ============================================================================
// Netlify Blobs Backend (Atomic per-record keys, strong consistency)
// ============================================================================
async function getBlobStore() {
  const { getStore } = await import('@netlify/blobs');
  return getStore({ name: 'discovery-carnival-db', consistency: 'strong' });
}

async function getVercelBlob(pathname) {
  const { get } = await import('@vercel/blob');
  const result = await get(pathname, { access: 'private', useCache: false });
  if (!result?.stream) return null;
  return {
    value: await new Response(result.stream).json(),
    etag: result.blob.etag,
  };
}

async function putVercelBlob(pathname, value, { etag, allowOverwrite = true } = {}) {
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
  let hasMore = true;
  while (hasMore) {
    const page = await list({ prefix, limit: 1000, cursor });
    blobs.push(...page.blobs);
    hasMore = page.hasMore;
    cursor = page.cursor;
  }
  return blobs;
}

function isVercelBlobConflict(error) {
  return (
    error?.status === 412 ||
    error?.name === 'BlobPreconditionFailedError' ||
    error?.name === 'BlobAlreadyExistsError' ||
    error?.code === 'blob_precondition_failed'
  );
}

function uniquenessKey(normalizedName, normalizedPhone) {
  const safeName = Buffer.from(normalizedName, 'utf8').toString('hex');
  return `uniqueness/${safeName}_${normalizedPhone}`;
}

// ============================================================================
// Public Database API
// ============================================================================
export const db = {
  getBackendName: detectBackend,

  async getAdminCredential(bootstrapHash = '') {
    const backend = detectBackend();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      if (bootstrapHash) {
        await pool.query(
          `INSERT INTO admin_credentials (id, password_hash, version)
           VALUES (1, $1, 1)
           ON CONFLICT (id) DO NOTHING`,
          [bootstrapHash]
        );
      }
      const result = await pool.query(
        'SELECT password_hash, version FROM admin_credentials WHERE id = 1'
      );
      const row = result.rows[0];
      return row
        ? { passwordHash: row.password_hash, version: Number(row.version) }
        : null;
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const key = 'admin/credentials';
      let credential = await store.get(key, { type: 'json' });
      if (!credential && bootstrapHash) {
        credential = { passwordHash: bootstrapHash, version: 1 };
        await store.setJSON(key, credential);
      }
      return credential;
    }

    if (backend === 'vercel-blob') {
      const key = 'admin/credentials.json';
      let stored = await getVercelBlob(key);
      if (!stored && bootstrapHash) {
        try {
          await putVercelBlob(key, { passwordHash: bootstrapHash, version: 1 }, {
            allowOverwrite: false,
          });
        } catch (error) {
          if (!isVercelBlobConflict(error)) throw error;
        }
        stored = await getVercelBlob(key);
      }
      return stored ? { ...stored.value, etag: stored.etag } : null;
    }

    const sqlite = await getSqliteDb();
    if (bootstrapHash) {
      sqlite
        .prepare(
          `INSERT INTO admin_credentials (id, password_hash, version, updated_at)
           VALUES (1, ?, 1, ?)
           ON CONFLICT (id) DO NOTHING`
        )
        .run(bootstrapHash, new Date().toISOString());
    }
    const row = sqlite
      .prepare('SELECT password_hash, version FROM admin_credentials WHERE id = 1')
      .get();
    return row ? { passwordHash: row.password_hash, version: row.version } : null;
  },

  async updateAdminPasswordHash(passwordHash, expectedVersion) {
    const backend = detectBackend();
    const updatedAt = new Date().toISOString();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const result = await pool.query(
        `UPDATE admin_credentials
         SET password_hash = $1, version = version + 1, updated_at = $2
         WHERE id = 1 AND version = $3
         RETURNING version`,
        [passwordHash, updatedAt, expectedVersion]
      );
      return result.rows[0] ? Number(result.rows[0].version) : null;
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const key = 'admin/credentials';
      const current = await store.get(key, { type: 'json' });
      if (!current || current.version !== expectedVersion) return null;
      const version = current.version + 1;
      await store.setJSON(key, { passwordHash, version, updatedAt });
      return version;
    }

    if (backend === 'vercel-blob') {
      const key = 'admin/credentials.json';
      const stored = await getVercelBlob(key);
      if (!stored || stored.value.version !== expectedVersion) return null;
      try {
        await putVercelBlob(
          key,
          { passwordHash, version: expectedVersion + 1, updatedAt },
          { etag: stored.etag }
        );
        return expectedVersion + 1;
      } catch (error) {
        if (isVercelBlobConflict(error)) return null;
        throw error;
      }
    }

    const sqlite = await getSqliteDb();
    const result = sqlite
      .prepare(
        `UPDATE admin_credentials
         SET password_hash = ?, version = version + 1, updated_at = ?
         WHERE id = 1 AND version = ?`
      )
      .run(passwordHash, updatedAt, expectedVersion);
    if (result.changes === 0) return null;
    return expectedVersion + 1;
  },

  async createRegistration(data, clientIpHash = null) {
    const backend = detectBackend();
    const id = randomId();
    const registrationCode = generateRegistrationCode();
    const createdAt = new Date().toISOString();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      try {
        const res = await pool.query(
          `INSERT INTO registrations (
            id, registration_code, participant_name, age, class_grade, father_name,
            contact_number, normalized_phone, normalized_name, school_name,
            created_at, client_ip_hash
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          RETURNING *`,
          [
            id,
            registrationCode,
            data.participantName,
            data.age,
            data.classGrade,
            data.fatherName,
            data.contactNumber,
            data.normalizedPhone,
            data.normalizedName,
            data.schoolName,
            createdAt,
            clientIpHash,
          ]
        );
        return mapPgRow(res.rows[0]);
      } catch (err) {
        if (err && err.code === '23505') {
          throw new DuplicateRegistrationError();
        }
        throw err;
      }
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const uKey = uniquenessKey(data.normalizedName, data.normalizedPhone);
      const existing = await store.get(uKey, { type: 'json' });
      if (existing) {
        throw new DuplicateRegistrationError();
      }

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

      await store.setJSON(uKey, { id, registrationCode, createdAt });
      await store.setJSON(`codes/${registrationCode}`, { id });
      await store.setJSON(`registrations/${id}`, record);
      return record;
    }

    if (backend === 'vercel-blob') {
      const uKey = `uniqueness/${uniquenessKey(data.normalizedName, data.normalizedPhone)}.json`;
      const existing = await getVercelBlob(uKey);
      if (existing) throw new DuplicateRegistrationError();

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

      try {
        await putVercelBlob(uKey, { id, registrationCode, createdAt }, { allowOverwrite: false });
      } catch (error) {
        if (isVercelBlobConflict(error)) throw new DuplicateRegistrationError();
        throw error;
      }
      await putVercelBlob(`registrations/${id}.json`, record);
      await putVercelBlob(`codes/${registrationCode}.json`, { id });
      return record;
    }

    // SQLite
    const sqlite = await getSqliteDb();
    try {
      sqlite
        .prepare(
          `INSERT INTO registrations (
            id, registration_code, participant_name, age, class_grade, father_name,
            contact_number, normalized_phone, normalized_name, school_name,
            created_at, client_ip_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          registrationCode,
          data.participantName,
          data.age,
          data.classGrade,
          data.fatherName,
          data.contactNumber,
          data.normalizedPhone,
          data.normalizedName,
          data.schoolName,
          createdAt,
          clientIpHash
        );
      return {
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
      };
    } catch (err) {
      if (err && String(err.message).includes('UNIQUE constraint failed')) {
        throw new DuplicateRegistrationError();
      }
      throw err;
    }
  },

  async findRegistrationByCodeAndLast4(registrationCode, last4) {
    const code = String(registrationCode || '').trim().toUpperCase();
    const digits4 = String(last4 || '').trim();
    if (!code || !/^\d{4}$/.test(digits4)) return null;

    const backend = detectBackend();
    let record = null;

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query(
        'SELECT * FROM registrations WHERE registration_code = $1 LIMIT 1',
        [code]
      );
      if (res.rows[0]) record = mapPgRow(res.rows[0]);
    } else if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const codeRef = await store.get(`codes/${code}`, { type: 'json' });
      if (codeRef?.id) {
        record = await store.get(`registrations/${codeRef.id}`, { type: 'json' });
      }
    } else if (backend === 'vercel-blob') {
      const codeRef = await getVercelBlob(`codes/${code}.json`);
      if (codeRef?.value?.id) {
        record = (await getVercelBlob(`registrations/${codeRef.value.id}.json`))?.value || null;
      }
    } else {
      const sqlite = await getSqliteDb();
      const row = sqlite
        .prepare('SELECT * FROM registrations WHERE registration_code = ? LIMIT 1')
        .get(code);
      if (row) record = mapSqliteRow(row);
    }

    if (!record || !record.normalizedPhone.endsWith(digits4)) {
      return null;
    }
    return record;
  },

  async listRegistrations({ search = '', classGrade = '', status = 'all' } = {}) {
    const backend = detectBackend();
    let rows = [];

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query('SELECT * FROM registrations ORDER BY created_at DESC');
      rows = res.rows.map(mapPgRow);
    } else if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const { blobs } = await store.list({ prefix: 'registrations/' });
      const loaded = await Promise.all(
        blobs.map((b) => store.get(b.key, { type: 'json' }))
      );
      rows = loaded
        .filter(Boolean)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    } else if (backend === 'vercel-blob') {
      const blobs = await listVercelBlobs('registrations/');
      const loaded = await Promise.all(
        blobs.map((blob) => getVercelBlob(blob.pathname))
      );
      rows = loaded
        .filter(Boolean)
        .map((entry) => entry.value)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    } else {
      const sqlite = await getSqliteDb();
      const raw = sqlite
        .prepare('SELECT * FROM registrations ORDER BY created_at DESC')
        .all();
      rows = raw.map(mapSqliteRow);
    }

    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (classGrade && classGrade !== 'all' && r.classGrade !== classGrade) return false;
      if (status === 'checked_in' && !r.checkedIn) return false;
      if (status === 'pending' && r.checkedIn) return false;
      if (q) {
        const hay = `${r.registrationCode} ${r.participantName} ${r.age || ''} ${r.fatherName} ${r.contactNumber} ${r.normalizedPhone} ${r.schoolName} ${r.classGrade}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  },

  async setCheckInStatus(id, checkedIn, actor) {
    const backend = detectBackend();
    const now = checkedIn ? new Date().toISOString() : null;
    const by = checkedIn ? actor : null;

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query(
        `UPDATE registrations
         SET checked_in = $1, checked_in_at = $2, checked_in_by = $3
         WHERE id = $4
         RETURNING *`,
        [Boolean(checkedIn), now, by, id]
      );
      return res.rows[0] ? mapPgRow(res.rows[0]) : null;
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const existing = await store.get(`registrations/${id}`, { type: 'json' });
      if (!existing) return null;
      const updated = {
        ...existing,
        checkedIn: Boolean(checkedIn),
        checkedInAt: now,
        checkedInBy: by,
      };
      await store.setJSON(`registrations/${id}`, updated);
      return updated;
    }

    if (backend === 'vercel-blob') {
      const key = `registrations/${id}.json`;
      const stored = await getVercelBlob(key);
      if (!stored) return null;
      const updated = { ...stored.value, checkedIn: Boolean(checkedIn), checkedInAt: now, checkedInBy: by };
      await putVercelBlob(key, updated, { etag: stored.etag });
      return updated;
    }

    const sqlite = await getSqliteDb();
    const res = sqlite
      .prepare(
        `UPDATE registrations
         SET checked_in = ?, checked_in_at = ?, checked_in_by = ?
         WHERE id = ?`
      )
      .run(checkedIn ? 1 : 0, now, by, id);
    if (res.changes === 0) return null;
    const row = sqlite.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
    return row ? mapSqliteRow(row) : null;
  },

  async deleteRegistration(id) {
    const backend = detectBackend();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query(
        'DELETE FROM registrations WHERE id = $1 RETURNING *',
        [id]
      );
      return res.rows[0] ? mapPgRow(res.rows[0]) : null;
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const existing = await store.get(`registrations/${id}`, { type: 'json' });
      if (!existing) return null;
      await store.delete(`registrations/${id}`);
      await store.delete(`codes/${existing.registrationCode}`);
      await store.delete(uniquenessKey(existing.normalizedName, existing.normalizedPhone));
      return existing;
    }

    if (backend === 'vercel-blob') {
      const key = `registrations/${id}.json`;
      const stored = await getVercelBlob(key);
      if (!stored) return null;
      await deleteVercelBlob(key);
      await deleteVercelBlob(`codes/${stored.value.registrationCode}.json`);
      await deleteVercelBlob(
        `uniqueness/${uniquenessKey(stored.value.normalizedName, stored.value.normalizedPhone)}.json`
      );
      return stored.value;
    }

    const sqlite = await getSqliteDb();
    const existing = sqlite.prepare('SELECT * FROM registrations WHERE id = ?').get(id);
    if (!existing) return null;
    sqlite.prepare('DELETE FROM registrations WHERE id = ?').run(id);
    return mapSqliteRow(existing);
  },

  async logAudit({ eventType, actor, targetId = null, detail, ipHash = null }) {
    const backend = detectBackend();
    const id = randomId();
    const createdAt = new Date().toISOString();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      await pool.query(
        `INSERT INTO audit_logs (id, event_type, actor, target_id, detail, ip_hash, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, eventType, actor, targetId, detail, ipHash, createdAt]
      );
      return;
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const key = `audit/${Date.now()}_${id}`;
      await store.setJSON(key, { id, eventType, actor, targetId, detail, ipHash, createdAt });
      return;
    }

    if (backend === 'vercel-blob') {
      await putVercelBlob(
        `audit/${Date.now()}_${id}.json`,
        { id, eventType, actor, targetId, detail, ipHash, createdAt }
      );
      return;
    }

    const sqlite = await getSqliteDb();
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, event_type, actor, target_id, detail, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, eventType, actor, targetId, detail, ipHash, createdAt);
  },

  async listAuditLogs(limit = 50) {
    const backend = detectBackend();

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query(
        'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1',
        [limit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        eventType: r.event_type,
        actor: r.actor,
        targetId: r.target_id,
        detail: r.detail,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const { blobs } = await store.list({ prefix: 'audit/' });
      const recent = blobs.slice(-limit);
      const loaded = await Promise.all(recent.map((b) => store.get(b.key, { type: 'json' })));
      return loaded
        .filter(Boolean)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, limit);
    }

    if (backend === 'vercel-blob') {
      const blobs = await listVercelBlobs('audit/');
      const loaded = await Promise.all(blobs.map((blob) => getVercelBlob(blob.pathname)));
      return loaded
        .filter(Boolean)
        .map((entry) => entry.value)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, limit);
    }

    const sqlite = await getSqliteDb();
    const rows = sqlite
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit);
    return rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      actor: r.actor,
      targetId: r.target_id,
      detail: r.detail,
      createdAt: r.created_at,
    }));
  },

  /**
   * Sliding-window rate limiter backed by the active database.
   */
  async checkAndIncrementRateLimit(bucketKey, { maxAttempts, windowMs, lockoutMs }) {
    const backend = detectBackend();
    const now = Date.now();

    const evaluate = (entry) => {
      if (entry && entry.lockedUntil > now) {
        return {
          allowed: false,
          retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000),
          entry,
        };
      }
      if (!entry || now - entry.windowStart > windowMs) {
        return {
          allowed: true,
          next: { attempts: 1, windowStart: now, lockedUntil: 0 },
        };
      }
      const nextAttempts = entry.attempts + 1;
      if (nextAttempts > maxAttempts) {
        const lockedUntil = now + lockoutMs;
        return {
          allowed: false,
          retryAfterSec: Math.ceil(lockoutMs / 1000),
          next: { attempts: nextAttempts, windowStart: entry.windowStart, lockedUntil },
        };
      }
      return {
        allowed: true,
        next: { attempts: nextAttempts, windowStart: entry.windowStart, lockedUntil: 0 },
      };
    };

    if (backend === 'postgresql') {
      const pool = await getPgPool();
      const res = await pool.query('SELECT * FROM rate_limits WHERE bucket_key = $1', [
        bucketKey,
      ]);
      const row = res.rows[0];
      const result = evaluate(
        row
          ? {
              attempts: Number(row.attempts),
              windowStart: Number(row.window_start),
              lockedUntil: Number(row.locked_until),
            }
          : null
      );
      if (result.next) {
        await pool.query(
          `INSERT INTO rate_limits (bucket_key, attempts, window_start, locked_until)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (bucket_key) DO UPDATE SET
             attempts = EXCLUDED.attempts,
             window_start = EXCLUDED.window_start,
             locked_until = EXCLUDED.locked_until`,
          [bucketKey, result.next.attempts, result.next.windowStart, result.next.lockedUntil]
        );
      }
      return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
    }

    if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      const key = `ratelimit/${bucketKey}`;
      const existing = await store.get(key, { type: 'json' });
      const result = evaluate(existing);
      if (result.next) {
        await store.setJSON(key, result.next);
      }
      return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
    }

    if (backend === 'vercel-blob') {
      const key = `ratelimit/${bucketKey}.json`;
      const stored = await getVercelBlob(key);
      const result = evaluate(stored?.value || null);
      if (result.next) {
        try {
          await putVercelBlob(key, result.next, stored ? { etag: stored.etag } : { allowOverwrite: false });
        } catch (error) {
          if (isVercelBlobConflict(error)) {
            const latest = await getVercelBlob(key);
            const retry = evaluate(latest?.value || null);
            return { allowed: retry.allowed, retryAfterSec: retry.retryAfterSec || 0 };
          }
          throw error;
        }
      }
      return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
    }

    const sqlite = await getSqliteDb();
    const row = sqlite
      .prepare('SELECT * FROM rate_limits WHERE bucket_key = ?')
      .get(bucketKey);
    const result = evaluate(
      row
        ? {
            attempts: row.attempts,
            windowStart: row.window_start,
            lockedUntil: row.locked_until,
          }
        : null
    );
    if (result.next) {
      sqlite
        .prepare(
          `INSERT INTO rate_limits (bucket_key, attempts, window_start, locked_until)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (bucket_key) DO UPDATE SET
             attempts = excluded.attempts,
             window_start = excluded.window_start,
             locked_until = excluded.locked_until`
        )
        .run(
          bucketKey,
          result.next.attempts,
          result.next.windowStart,
          result.next.lockedUntil
        );
    }
    return { allowed: result.allowed, retryAfterSec: result.retryAfterSec || 0 };
  },

  async clearRateLimit(bucketKey) {
    const backend = detectBackend();
    if (backend === 'postgresql') {
      const pool = await getPgPool();
      await pool.query('DELETE FROM rate_limits WHERE bucket_key = $1', [bucketKey]);
    } else if (backend === 'netlify-blobs') {
      const store = await getBlobStore();
      await store.delete(`ratelimit/${bucketKey}`);
    } else if (backend === 'vercel-blob') {
      await deleteVercelBlob(`ratelimit/${bucketKey}.json`);
    } else {
      const sqlite = await getSqliteDb();
      sqlite.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').run(bucketKey);
    }
  },

  /**
   * Verifies database connectivity, schema readiness, and counts.
   */
  async checkHealth() {
    const started = Date.now();
    const backend = detectBackend();
    const all = await this.listRegistrations();
    const checkedInCount = all.filter((r) => r.checkedIn).length;
    const latencyMs = Date.now() - started;

    return {
      ok: true,
      backend,
      latencyMs,
      totalRegistrations: all.length,
      checkedInCount,
      pendingCount: all.length - checkedInCount,
      schemaVerified: true,
      storageNote:
        backend === 'postgresql'
          ? 'Connected to PostgreSQL (DATABASE_URL) with relational constraints.'
          : backend === 'netlify-blobs'
            ? 'Connected to Netlify Blobs (strong consistency). Set DATABASE_URL in Netlify for external PostgreSQL if preferred.'
            : backend === 'vercel-blob'
              ? 'Connected to private Vercel Blob storage (no DATABASE_URL required).'
              : 'Connected to local SQLite (.data/carnival.db) for development/testing.',
    };
  },

  async closeForTests() {
    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
    if (pgPool) {
      await pgPool.end();
      pgPool = null;
      pgInitialized = false;
    }
  },
};
