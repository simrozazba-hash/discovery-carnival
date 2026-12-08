import crypto from 'node:crypto';
import { ConfigError, getSecurityConfig } from './lib/config.mjs';
import {
  deriveCsrfToken,
  hashPassword,
  hashIdentifier,
  randomId,
  signToken,
  verifyPassword,
} from './lib/crypto.mjs';
import { db } from './lib/db-vercel.mjs';
import {
  buildSessionCookie,
  clearSessionCookie,
  getClientIp,
  jsonResponse,
  parseJsonBody,
  requireAdminAuth,
  verifySameOrigin,
} from './lib/http.mjs';

const SESSION_TTL_SEC = 2 * 60 * 60; // 2 hours

function constantTimeEquals(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export default async function handler(req, context) {
  try {
    if (req.method === 'GET') {
      const auth = await requireAdminAuth(req, { requireCsrf: false });
      if (!auth.authenticated) {
        return jsonResponse(200, { authenticated: false });
      }
      return jsonResponse(200, {
        authenticated: true,
        username: auth.session.sub,
        role: auth.session.role,
        expiresAt: new Date(auth.session.exp).toISOString(),
        csrfToken: auth.csrfToken,
      });
    }

    if (req.method === 'DELETE') {
      const config = getSecurityConfig({ requireAdmin: true });
      if (!verifySameOrigin(req, config.allowedOrigin)) {
        return jsonResponse(403, { error: 'Origin verification failed.' });
      }
      const auth = await requireAdminAuth(req, { requireCsrf: true });
      if (auth.authenticated) {
        await db.logAudit({
          eventType: 'ADMIN_LOGOUT',
          actor: auth.session.sub,
          detail: 'Admin signed out.',
          ipHash: hashIdentifier(getClientIp(req, context), config.sessionSecret),
        });
      }
      return jsonResponse(
        200,
        { ok: true, authenticated: false },
        { 'Set-Cookie': clearSessionCookie(req) }
      );
    }

    if (req.method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed.' });
    }

    const config = getSecurityConfig({ requireAdmin: true });
    if (!verifySameOrigin(req, config.allowedOrigin)) {
      return jsonResponse(403, { error: 'Cross-origin authentication requests are blocked.' });
    }

    const parsed = await parseJsonBody(req);
    if (!parsed.ok) {
      return jsonResponse(parsed.status, { error: parsed.error });
    }

    const body = parsed.data;
    if (body?.action === 'change-password') {
      const auth = await requireAdminAuth(req, { requireCsrf: true });
      if (!auth.authenticated) {
        return jsonResponse(auth.status, { error: auth.error });
      }

      const currentPassword =
        typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const confirmPassword =
        typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

      if (!currentPassword || !newPassword || !confirmPassword) {
        return jsonResponse(400, { error: 'Complete all password fields.' });
      }
      if (newPassword.length < 8 || newPassword.length > 256) {
        return jsonResponse(400, {
          error: 'The new password must be between 8 and 256 characters.',
        });
      }
      if (newPassword !== confirmPassword) {
        return jsonResponse(400, { error: 'The new passwords do not match.' });
      }

      const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);
      const bucketKey = `password-change:${ipHash}`;
      const rateCheck = await db.checkAndIncrementRateLimit(bucketKey, {
        maxAttempts: 5,
        windowMs: 15 * 60 * 1000,
        lockoutMs: 15 * 60 * 1000,
      });
      if (!rateCheck.allowed) {
        return jsonResponse(
          429,
          { error: `Too many password-change attempts. Retry in ${rateCheck.retryAfterSec} seconds.` },
          { 'Retry-After': String(rateCheck.retryAfterSec) }
        );
      }

      let credential = config.adminPasswordResetHash
        ? await db.resetAdminCredential(config.adminPasswordResetHash)
        : await db.getAdminCredential(config.adminPasswordHash);
      if (
        !credential ||
        !verifyPassword(currentPassword, { adminPasswordHash: credential.passwordHash })
      ) {
        await db.logAudit({
          eventType: 'ADMIN_PASSWORD_CHANGE_FAILED',
          actor: auth.session.sub,
          detail: 'Admin password change failed current-password verification.',
          ipHash,
        });
        return jsonResponse(401, { error: 'Current password is incorrect.' });
      }
      if (verifyPassword(newPassword, { adminPasswordHash: credential.passwordHash })) {
        return jsonResponse(400, { error: 'Choose a password different from the current one.' });
      }

      const version = await db.updateAdminPasswordHash(
        hashPassword(newPassword),
        credential.version
      );
      if (version === null) {
        return jsonResponse(409, {
          error: 'Admin credentials changed in another session. Sign in again.',
        });
      }

      await db.clearRateLimit(bucketKey);
      await db.logAudit({
        eventType: 'ADMIN_PASSWORD_CHANGED',
        actor: auth.session.sub,
        detail: `Admin password changed; credential version is now ${version}.`,
        ipHash,
      });

      return jsonResponse(
        200,
        { ok: true, message: 'Password changed. Sign in again with your new password.' },
        { 'Set-Cookie': clearSessionCookie(req) }
      );
    }

    if (body?.action === 'logout') {
      const auth = await requireAdminAuth(req, { requireCsrf: true });
      if (auth.authenticated) {
        await db.logAudit({
          eventType: 'ADMIN_LOGOUT',
          actor: auth.session.sub,
          detail: 'Admin signed out.',
          ipHash: hashIdentifier(getClientIp(req, context), config.sessionSecret),
        });
      }
      return jsonResponse(
        200,
        { ok: true, authenticated: false },
        { 'Set-Cookie': clearSessionCookie(req) }
      );
    }

    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!username || !password) {
      return jsonResponse(400, { error: 'Username and password are required.' });
    }

    const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);
    const bucketKey = `login:${ipHash}`;
    const rateCheck = await db.checkAndIncrementRateLimit(bucketKey, {
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });

    if (!rateCheck.allowed) {
      await db.logAudit({
        eventType: 'ADMIN_LOGIN_LOCKED',
        actor: username.slice(0, 32),
        detail: 'Login temporarily locked due to repeated failed attempts.',
        ipHash,
      });
      return jsonResponse(
        429,
        {
          error: `Too many failed login attempts. Account login locked for ${rateCheck.retryAfterSec} seconds.`,
        },
        { 'Retry-After': String(rateCheck.retryAfterSec) }
      );
    }

    const credential = config.adminPasswordResetHash
      ? await db.resetAdminCredential(config.adminPasswordResetHash)
      : await db.getAdminCredential(config.adminPasswordHash);
    const userMatches = constantTimeEquals(username, config.adminUsername);
    const passMatches =
      credential && verifyPassword(password, { adminPasswordHash: credential.passwordHash });

    if (!userMatches || !passMatches) {
      await db.logAudit({
        eventType: 'ADMIN_LOGIN_FAILED',
        actor: username.slice(0, 32) || 'unknown',
        detail: 'Invalid admin credentials submitted.',
        ipHash,
      });
      return jsonResponse(401, { error: 'Invalid admin username or password.' });
    }

    await db.clearRateLimit(bucketKey);

    const now = Date.now();
    const jti = randomId();
    const exp = now + SESSION_TTL_SEC * 1000;
    const sessionToken = signToken(
      {
        sub: config.adminUsername,
        role: 'admin',
        credentialVersion: credential.version,
        jti,
        iat: now,
        exp,
      },
      config.sessionSecret
    );
    const csrfToken = deriveCsrfToken(jti, config.sessionSecret);

    await db.logAudit({
      eventType: 'ADMIN_LOGIN_SUCCESS',
      actor: config.adminUsername,
      detail: 'Admin authenticated successfully.',
      ipHash,
    });

    return jsonResponse(
      200,
      {
        ok: true,
        authenticated: true,
        username: config.adminUsername,
        role: 'admin',
        expiresAt: new Date(exp).toISOString(),
        csrfToken,
      },
      { 'Set-Cookie': buildSessionCookie(sessionToken, SESSION_TTL_SEC, req) }
    );
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    console.error('Auth error:', err);
    return jsonResponse(500, { error: 'Authentication service failed.' });
  }
}
