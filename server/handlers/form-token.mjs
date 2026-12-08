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
    const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);

    const formToken = signToken(
      {
        purpose: 'carnival-registration',
        nonce: randomId(),
        iat: now,
        exp: now + TOKEN_TTL_MS,
        ipHash,
      },
      config.sessionSecret
    );

    return jsonResponse(200, {
      formToken,
      expiresInSeconds: Math.floor(TOKEN_TTL_MS / 1000),
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    return jsonResponse(500, { error: 'Unable to initialize secure registration token.' });
  }
}
