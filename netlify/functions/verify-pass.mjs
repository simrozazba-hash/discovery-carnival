import { ConfigError, getSecurityConfig } from './lib/config.mjs';
import { createPassSignature, hashIdentifier } from './lib/crypto.mjs';
import { db } from './lib/db.mjs';
import { getClientIp, jsonResponse } from './lib/http.mjs';

export default async function handler(req, context) {
  if (req.method !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const config = getSecurityConfig({ requireAdmin: false });
    const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);

    const rateCheck = await db.checkAndIncrementRateLimit(`verify:${ipHash}`, {
      maxAttempts: 25,
      windowMs: 10 * 60 * 1000,
      lockoutMs: 10 * 60 * 1000,
    });
    if (!rateCheck.allowed) {
      return jsonResponse(
        429,
        { error: `Too many verification requests. Retry in ${rateCheck.retryAfterSec}s.` },
        { 'Retry-After': String(rateCheck.retryAfterSec) }
      );
    }

    const url = new URL(req.url);
    const code = (url.searchParams.get('code') || '').trim().toUpperCase();
    const phone4 = (url.searchParams.get('phone4') || '').trim();

    if (!/^DC-2026-[A-Z0-9]{6}$/.test(code) || !/^\d{4}$/.test(phone4)) {
      return jsonResponse(400, {
        error: 'Provide a valid Registration Code (e.g., DC-2026-XXXXXX) and the last 4 digits of the registered mobile number.',
      });
    }

    const record = await db.findRegistrationByCodeAndLast4(code, phone4);
    if (!record) {
      return jsonResponse(404, {
        error: 'No matching registration found for that Registration Code and mobile digits.',
      });
    }

    const passSignature = createPassSignature(
      record.registrationCode,
      record.normalizedPhone,
      config.sessionSecret
    );

    return jsonResponse(200, {
      verified: true,
      registration: {
        registrationCode: record.registrationCode,
        participantName: record.participantName,
        classGrade: record.classGrade,
        fatherName: record.fatherName,
        maskedPhone: `+91 XXXXX X${record.normalizedPhone.slice(-4)}`,
        schoolName: record.schoolName,
        checkedIn: record.checkedIn,
        checkedInAt: record.checkedInAt,
        createdAt: record.createdAt,
        passSignature,
      },
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    return jsonResponse(500, { error: 'Unable to verify registration pass.' });
  }
}
