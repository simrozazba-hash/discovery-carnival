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
import formTokenHandler from '../netlify/functions/form-token.mjs';
import registerHandler from '../netlify/functions/register.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

const validRegistration = {
  participantName: 'Aarav Sharma',
  age: 8,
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

test('does not expose the retired public pass-verification endpoint', () => {
  const endpointPath = new URL('../netlify/functions/verify-pass.mjs', import.meta.url);
  assert.equal(fs.existsSync(endpointPath), false);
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
  assert.equal(result.data.age, 8);
  assert.equal(result.data.normalizedName, 'aarav sharma');
  assert.equal(result.data.normalizedPhone, '9876543210');
});

test('rejects unapproved classes, invalid contact numbers, and missing consent', () => {
  for (const changes of [
    { classGrade: 'Principal' },
    { age: 1 },
    { age: 'not-an-age' },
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

  const formTokenResponse = await formTokenHandler(
    new Request('https://portal.test/api/form-token'),
    {}
  );
  assert.equal(formTokenResponse.status, 200);
  const formSecurity = await formTokenResponse.json();
  assert.equal(formSecurity.challengeQuestion, undefined);

  await new Promise((resolve) => setTimeout(resolve, 1550));
  const registrationResponse = await registerHandler(
    new Request('https://portal.test/api/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://portal.test',
      },
      body: JSON.stringify({
        ...validRegistration,
        formToken: formSecurity.formToken,
      }),
    }),
    {}
  );
  assert.equal(registrationResponse.status, 201);
  const registrationData = await registrationResponse.json();
  const created = registrationData.registration;
  assert.equal(created.participantName, validRegistration.participantName);
  assert.equal(created.age, validRegistration.age);
  assert.match(created.registrationCode, /^DC-2026-[A-Z0-9]{6}$/);

  const validation = validateRegistrationInput(validRegistration);
  assert.equal(validation.valid, true);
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
  const sessionStatus = await authHandler(
    new Request('https://portal.test/api/auth', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(sessionStatus.status, 200);
  assert.equal((await sessionStatus.json()).authenticated, true);

  const authenticatedHealth = await adminHandler(
    new Request('https://portal.test/api/admin?action=db-health', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(authenticatedHealth.status, 200);
  const healthData = await authenticatedHealth.json();
  assert.equal(healthData.health.totalRegistrations, 1);

  const listing = await adminHandler(
    new Request('https://portal.test/api/admin', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(listing.status, 200);
  const listingData = await listing.json();
  assert.equal(listingData.registrations.length, 1);
  assert.equal(listingData.registrations[0].age, validRegistration.age);

  const auditResponse = await adminHandler(
    new Request('https://portal.test/api/admin?action=audit-logs', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(auditResponse.status, 200);
  assert.ok((await auditResponse.json()).logs.some((entry) => entry.eventType === 'REGISTRATION_CREATED'));

  const exportResponse = await adminHandler(
    new Request('https://portal.test/api/admin?action=export', {
      headers: { Cookie: sessionCookie },
    }),
    {}
  );
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-type'), /text\/csv/);
  const exportCsv = await exportResponse.text();
  assert.match(exportCsv, /Aarav Sharma/);
  assert.match(exportCsv, /,"8","Class 4",/);

  const checkInResponse = await adminHandler(
    new Request('https://portal.test/api/admin', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        Origin: 'https://portal.test',
        'X-CSRF-Token': loginData.csrfToken,
      },
      body: JSON.stringify({ id: created.id, checkedIn: true }),
    }),
    {}
  );
  assert.equal(checkInResponse.status, 200);
  assert.equal((await checkInResponse.json()).registration.checkedIn, true);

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
  const newPasswordLoginData = await newPasswordLogin.json();
  assert.equal(newPasswordLoginData.authenticated, true);

  const newSessionCookie = newPasswordLogin.headers.get('set-cookie').split(';', 1)[0];
  const deleteResponse = await adminHandler(
    new Request('https://portal.test/api/admin', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Cookie: newSessionCookie,
        Origin: 'https://portal.test',
        'X-CSRF-Token': newPasswordLoginData.csrfToken,
      },
      body: JSON.stringify({ id: created.id }),
    }),
    {}
  );
  assert.equal(deleteResponse.status, 200);

  const logoutResponse = await authHandler(
    new Request('https://portal.test/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: newSessionCookie,
        Origin: 'https://portal.test',
        'X-CSRF-Token': newPasswordLoginData.csrfToken,
      },
      body: JSON.stringify({ action: 'logout' }),
    }),
    {}
  );
  assert.equal(logoutResponse.status, 200);
  assert.match(logoutResponse.headers.get('set-cookie'), /Max-Age=0/);
});

test('selects private Vercel Blob storage for Vercel deployments', (t) => {
  const prior = {
    vercel: process.env.VERCEL,
    databaseUrl: process.env.DATABASE_URL,
    netlify: process.env.NETLIFY,
    blobsContext: process.env.NETLIFY_BLOBS_CONTEXT,
  };
  process.env.VERCEL = '1';
  delete process.env.DATABASE_URL;
  delete process.env.NETLIFY;
  delete process.env.NETLIFY_BLOBS_CONTEXT;

  t.after(() => {
    if (prior.vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prior.vercel;
    if (prior.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prior.databaseUrl;
    if (prior.netlify === undefined) delete process.env.NETLIFY;
    else process.env.NETLIFY = prior.netlify;
    if (prior.blobsContext === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = prior.blobsContext;
  });

  assert.equal(db.getBackendName(), 'vercel-blob');
});

test('adapts Vercel Web requests and client IP to the shared handler contract', async () => {
  const endpoint = adaptHandler(async (request, context) =>
    Response.json({ path: new URL(request.url).pathname, ip: context.ip })
  );
  const response = await endpoint.fetch(
    new Request('https://portal.test/api/check', {
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
    })
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    path: '/api/check',
    ip: '203.0.113.10',
  });
});