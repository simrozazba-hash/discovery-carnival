import crypto from 'node:crypto';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Hashes a password with a fresh 16-byte random salt using scrypt.
 */
export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT_PARAMS);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

/**
 * Constant-time password verification supporting salted scrypt hashes.
 */
export function verifyPassword(password, { adminPasswordHash }) {
  if (
    typeof password !== 'string' ||
    password.length === 0 ||
    password.length > 256 ||
    typeof adminPasswordHash !== 'string' ||
    !adminPasswordHash
  ) {
    return false;
  }

  const parts = adminPasswordHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length, SCRYPT_PARAMS);
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Signs a JSON payload using HMAC-SHA256.
 */
export function signToken(payload, secret) {
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest();
  return `${encodedPayload}.${toBase64Url(signature)}`;
}

/**
 * Verifies an HMAC-SHA256 signed token and checks optional `exp` timestamp (epoch ms).
 */
export function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest();

  let actualSig;
  try {
    actualSig = fromBase64Url(encodedSig);
  } catch {
    return null;
  }

  if (actualSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(fromBase64Url(encodedPayload).toString('utf8'));
    if (payload && typeof payload.exp === 'number' && Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Derives a session-bound CSRF token.
 */
export function deriveCsrfToken(sessionId, secret) {
  return toBase64Url(
    crypto.createHmac('sha256', secret).update(`csrf:${sessionId}`).digest()
  );
}

/**
 * Constant-time verification of a session-bound CSRF token.
 */
export function verifyCsrfToken(providedToken, sessionId, secret) {
  if (typeof providedToken !== 'string' || !providedToken || !sessionId) return false;
  const expected = deriveCsrfToken(sessionId, secret);
  const a = Buffer.from(providedToken, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Creates a tamper-evident HMAC verification code for a student's Carnival Pass.
 */
export function createPassSignature(registrationCode, normalizedPhone, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`pass:${registrationCode}:${normalizedPhone}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
}

/**
 * Privacy-preserving keyed hash of an IP address or username for rate-limiting/audit logs.
 */
export function hashIdentifier(value, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`id:${value || 'unknown'}`)
    .digest('hex')
    .slice(0, 24);
}

export function randomId() {
  return crypto.randomUUID();
}
