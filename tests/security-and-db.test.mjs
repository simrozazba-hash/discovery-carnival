import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  deriveCsrfToken,
  hashPassword,
  signToken,
  verifyCsrfToken,
  verifyPassword,
  verifyToken,
} from '../netlify/functions/lib/crypto.mjs';
import { db, DuplicateRegistrationError } from '../netlify/functions/lib/db.mjs';
import {
  escapeCsvCell,
  normalizePhoneNumber,
  validateRegistrationInput,
} from '../netlify/functions/lib/validation.mjs';
import authHandler from '../netlify/functions/auth.mjs';
import adminHandler from '../netlify/functions/admin.mjs';

const validRegistration = {
  participantName: 'Aarav Sharma',
  classGrade: 'Class 4',
  fatherName: 'Rajesh Sharma',
  contactNumber: '9876543210',
  schoolName: 'Sri Sai Saraswathi Vidyaniketan School',
  consent: true,
};

test('includes the mandatory official school logo asset', () => {
  const logoPath = new URL('../public/assets/school-logo.png', import.meta.url);
  assert.equal(fs.existsSync(logoPath), true);
});

test('normalizes valid Indian mobile numbers and rejects invalid numbers', () => {
  assert.deepEqual(normalizePhoneNumber('+91 98765 43210'), {
    normalizedPhone: '9876543210',
    contactNumber: '+91 98765 43210',
  });
  assert.equal(normalizePhoneNumber('1234567890'), null);
});

test('validates and normalizes registration input on the server', () => {
  const result = validateRegistrationInput({ ...validRegistration, participantName: '  Aarav   Sharma  ' });
  assert.equal(result.valid, true);
  assert.equal(result.data.participantName, 'Aarav Sharma');
  assert.equal(result.data.normalizedName, 'aarav sharma');
  assert.equal(result.data.normalizedPhone, '9876543210');
});

test('rejects unapproved classes, invalid contact numbers, and missing consent', () => {
  for (const changes of [
    { classGrade: 'Principal' },
    { contactNumber: '1234567890' },
    { consent: false },
  ]) {
    const result = validateRegistrationInput({ ...validRegistration, ...changes });
    assert.equal(result.valid, false);
    assert.ok(Object.keys(result.errors).length > 0);
  }
});

test('rejects populated honeypot fields', () => {
  const result = validateRegistrationInput({ ...validRegistration, website: 'bot-filled' });
  assert.equal(result.valid, false);
  assert.equal(result.isBot, true);
});

test('neutralizes spreadsheet formulas in CSV cells', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "\"'=SUM(A1:A2)\"");
  assert.equal(escapeCsvCell('A "quoted" value'), '"A ""quoted"" value"');
});

test('verifies salted scrypt passwords without accepting a wrong password', () => {
  const adminPasswordHash = hashPassword('a-long-test-password');
  const config = { adminPasswordHash, adminPasswordPlain: '' };
  assert.equal(verifyPassword('a-long-test-password', config), true);
  assert.equal(verifyPassword('wrong-password', config), false);
});

test('verifies signed tokens and rejects tampering and expiration', () => {
  const secret = 'test-secret-with-more-than-thirty-two-characters';
  const token = signToken({ sub: 'admin', exp: Date.now() + 60_000 }, secret);
  assert.equal(verifyToken(token, secret)?.sub, 'admin');
  assert.equal(verifyToken(`${token}x`, secret), null);
  assert.equal(verifyToken(signToken({ exp: Date.now() - 1 }, secret), secret), null);
});

test('binds CSRF tokens to the session identifier and secret', () => {
  const secret = 'test-secret-with-more-than-thirty-two-characters';
  const csrfToken = deriveCsrfToken('session-a', secret);
  assert.equal(verifyCsrfToken(csrfToken, 'session-a', secret), true);
  assert.equal(verifyCsrfToken(csrfToken, 'session-b', secret), false);
});

test('persists registrations and protects admin database operations with authenticated sessions', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carnival-db-test-'));
  const priorEnv = {
    databaseUrl: process.env.DATABASE_URL,
    netlify: process.env.NETLIFY,
    blobsContext: process.env.NETLIFY_BLOBS_CONTEXT,
    localDbPath: process.env.LOCAL_DB_PATH,
    sessionSecret: process.env.SESSION_SECRET,
    adminUsername: process.env.ADMIN_USERNAME,
    adminPasswordHash: process.env.ADMIN_PASSWORD_HASH,
    adminPassword: process.env.ADMIN_PASSWORD,
  };

  delete process.env.DATABASE_URL;
  delete process.env.NETLIFY_BLOBS_CONTEXT;
  process.env.NETLIFY = 'false';
  process.env.LOCAL_DB_PATH = path.join(tempDir, 'test.sqlite');

  t.after(async () => {
    await db.closeForTests();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (priorEnv.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorEnv.databaseUrl;
    if (priorEnv.netlify === undefined) delete process.env.NETLIFY;
    else process.env.NETLIFY = priorEnv.netlify;
    if (priorEnv.blobsContext === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = priorEnv.blobsContext;
    if (priorEnv.localDbPath === undefined) delete process.env.LOCAL_DB_PATH;
    else process.env.LOCAL_DB_PATH = priorEnv.localDbPath;
    if (priorEnv.sessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = priorEnv.sessionSecret;
    if (priorEnv.adminUsername === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = priorEnv.adminUsername;
    if (priorEnv.adminPasswordHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = priorEnv.adminPasswordHash;
    if (priorEnv.adminPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = priorEnv.adminPassword;
  });

  const validation = validateRegistrationInput(validRegistration);
  assert.equal(validation.valid, true);
  const created = await db.createRegistration(validation.data);
  assert.equal(created.participantName, validRegistration.participantName);

  await assert.rejects(
    db.createRegistration(validation.data),
    DuplicateRegistrationError
  );

  const health = await db.checkHealth();
  assert.equal(health.ok, true);
  assert.equal(health.backend, 'sqlite');
  assert.equal(health.totalRegistrations, 1);

  process.env.SESSION_SECRET = 'integration-test-secret-with-at-least-thirty-two-characters';
  process.env.ADMIN_USERNAME = 'test-admin';
  process.env.ADMIN_PASSWORD_HASH = hashPassword('test-admin-password');
  delete process.env.ADMIN_PASSWORD;

  const unauthenticated = await adminHandler(
    new Request('https://portal.test/api/admin'),
    {}
  );
  assert.equal(unauthenticated.status, 401);

  const login = await authHandler(
    new Request('https://portal.test/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://portal.test',
      },
      body: JSON.stringify({ username: 'test-admin', password: 'test-admin-password' }),
    }),
    {}
  );
  assert.equal(login.status, 200);
  const loginData = await login.json();
  assert.equal(loginData.authenticated, true);
  assert.ok(loginData.csrfToken);

  const sessionCookie = login.headers.get('set-cookie').split(';', 1)[0];
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  const authenticatedHealth = await adminHandler(
    new Request('https://portal.test/api/admin?action=db-health', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(authenticatedHealth.status, 200);

  const mutationWithoutCsrf = await adminHandler(
    new Request('https://portal.test/api/admin', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        Origin: 'https://portal.test',
      },
      body: JSON.stringify({ id: created.id, checkedIn: true }),
    }),
    {}
  );
  assert.equal(mutationWithoutCsrf.status, 403);

  const passwordChange = await authHandler(
    new Request('https://portal.test/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://portal.test',
        Cookie: sessionCookie,
        'X-CSRF-Token': loginData.csrfToken,
      },
      body: JSON.stringify({
        action: 'change-password',
        currentPassword: 'test-admin-password',
        newPassword: 'new-test-admin-password',
        confirmPassword: 'new-test-admin-password',
      }),
    }),
    {}
  );
  assert.equal(passwordChange.status, 200);
  assert.match(passwordChange.headers.get('set-cookie'), /Max-Age=0/);

  const staleSession = await adminHandler(
    new Request('https://portal.test/api/admin?action=db-health', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(staleSession.status, 401);

  const oldPasswordLogin = await authHandler(
    new Request('https://portal.test/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://portal.test',
      },
      body: JSON.stringify({ username: 'test-admin', password: 'test-admin-password' }),
    }),
    {}
  );
  assert.equal(oldPasswordLogin.status, 401);

  const newPasswordLogin = await authHandler(
    new Request('https://portal.test/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://portal.test',
      },
      body: JSON.stringify({ username: 'test-admin', password: 'new-test-admin-password' }),
    }),
    {}
  );
  assert.equal(newPasswordLogin.status, 200);
  assert.equal((await newPasswordLogin.json()).authenticated, true);
});