import { ConfigError, getSecurityConfig } from './lib/config.mjs';
import { hashIdentifier, randomId, signToken } from './lib/crypto.mjs';
import { getClientIp, jsonResponse } from './lib/http.mjs';

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export default async function handler(req, context) {
  if (req.method !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const config = getSecurityConfig({ requireAdmin: false });
    const now = Date.now();
    const a = Math.floor(Math.random() * 8) + 2; // 2..9
    const b = Math.floor(Math.random() * 8) + 1; // 1..8
    const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);

    const formToken = signToken(
      {
        purpose: 'carnival-registration',
        nonce: randomId(),
        iat: now,
        exp: now + TOKEN_TTL_MS,
        expectedAnswer: a + b,
        ipHash,
      },
      config.sessionSecret
    );

    return jsonResponse(200, {
      formToken,
      challengeQuestion: `Security Verification: What is ${a} + ${b}?`,
      expiresInSeconds: Math.floor(TOKEN_TTL_MS / 1000),
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    return jsonResponse(500, { error: 'Unable to initialize secure registration token.' });
  }
}
