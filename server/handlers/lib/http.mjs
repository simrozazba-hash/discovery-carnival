import { getSecurityConfig } from './config.mjs';
import { verifyToken, verifyCsrfToken, deriveCsrfToken } from './crypto.mjs';
import { db } from './db-vercel.mjs';

export const ADMIN_COOKIE_NAME = 'dc_admin_session';

const BASE_SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function getClientIp(req, context) {
  if (context && context.ip) return context.ip;
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const vercelIp = req.headers.get('x-vercel-forwarded-for');
  if (vercelIp) return vercelIp.split(',')[0].trim();
  return '127.0.0.1';
}

export function parseCookies(req) {
  const header = req.headers.get('cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

export function buildSessionCookie(token, maxAgeSec, req) {
  const url = new URL(req.url);
  const isHttps =
    url.protocol === 'https:' ||
    req.headers.get('x-forwarded-proto') === 'https';

  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(req) {
  return buildSessionCookie('', 0, req);
}

/**
 * Verifies same-origin for state-changing requests (POST/PATCH/DELETE).
 */
export function verifySameOrigin(req, allowedOriginOverride = '') {
  const origin = req.headers.get('origin');
  const reqUrl = new URL(req.url);
  const expectedOrigin = allowedOriginOverride || reqUrl.origin;

  // Browsers always send Origin on fetch POST/PATCH/DELETE; if present it must match
  if (origin) {
    const normalizedExpected = expectedOrigin.replace(/\/$/, '');
    const normalizedOrigin = origin.replace(/\/$/, '');
    if (normalizedOrigin !== normalizedExpected) {
      return false;
    }
  }

  const referer = req.headers.get('referer');
  if (!origin && referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin !== expectedOrigin) return false;
    } catch {
      return false;
    }
  }

  return true;
}

export async function parseJsonBody(req, maxBytes = 16384) {
  const contentType = req.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type must be application/json.' };
  }
  const text = await req.text();
  if (text.length > maxBytes) {
    return { ok: false, status: 413, error: 'Request payload is too large.' };
  }
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON payload.' };
  }
}

/**
 * Authenticates the admin session cookie and optionally verifies CSRF header on mutations.
 */
export async function requireAdminAuth(req, { requireCsrf = false } = {}) {
  const config = getSecurityConfig({ requireAdmin: true });
  const cookies = parseCookies(req);
  const token = cookies[ADMIN_COOKIE_NAME];
  if (!token) {
    return { authenticated: false, status: 401, error: 'Authentication required. Please log in as Admin.' };
  }

  const session = verifyToken(token, config.sessionSecret);
  if (!session || session.role !== 'admin' || !session.jti || !session.sub) {
    return { authenticated: false, status: 401, error: 'Session expired or invalid. Please log in again.' };
  }

  const credential = await db.getAdminCredential(config.adminPasswordHash);
  if (!credential || session.credentialVersion !== credential.version) {
    return { authenticated: false, status: 401, error: 'Admin credentials changed. Please sign in again.' };
  }

  if (requireCsrf) {
    if (!verifySameOrigin(req, config.allowedOrigin)) {
      return { authenticated: false, status: 403, error: 'Origin verification failed.' };
    }
    const csrfHeader = req.headers.get('x-csrf-token') || '';
    if (!verifyCsrfToken(csrfHeader, session.jti, config.sessionSecret)) {
      return { authenticated: false, status: 403, error: 'Invalid or missing CSRF token.' };
    }
  }

  return {
    authenticated: true,
    session,
    csrfToken: deriveCsrfToken(session.jti, config.sessionSecret),
    config,
  };
}
