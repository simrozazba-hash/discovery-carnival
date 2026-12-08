import fs from 'node:fs';
import path from 'node:path';

let envLoaded = false;

/**
 * Loads .env variables in local non-production runs without overriding real env vars.
 */
export function loadLocalEnvOnce() {
  if (envLoaded) return;
  envLoaded = true;
  if (process.env.VERCEL === '1') return;

  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.statusCode = 503;
  }
}

/**
 * Returns validated security configuration. Fails closed if critical secrets are missing.
 */
export function getSecurityConfig({ requireAdmin = false } = {}) {
  loadLocalEnvOnce();

  const sessionSecret = process.env.SESSION_SECRET || '';
  if (sessionSecret.length < 32) {
    throw new ConfigError(
      'Server security configuration incomplete: SESSION_SECRET (minimum 32 characters) must be configured in environment variables.'
    );
  }

  const hasVercelBlobAuth = Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  );
  if (process.env.VERCEL === '1' && !hasVercelBlobAuth) {
    throw new ConfigError(
      'Private storage is not connected. Create a private Vercel Blob store and connect it to this project, then redeploy.'
    );
  }

  const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
  const adminPasswordHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();

  if (requireAdmin && !adminPasswordHash) {
    throw new ConfigError(
      'Admin authentication is not configured: set ADMIN_PASSWORD_HASH in Vercel environment variables.'
    );
  }

  return {
    sessionSecret,
    adminUsername,
    adminPasswordHash,
    allowedOrigin: (process.env.ALLOWED_ORIGIN || '').trim(),
    isProduction: process.env.VERCEL === '1' || process.env.NODE_ENV === 'production',
  };
}
