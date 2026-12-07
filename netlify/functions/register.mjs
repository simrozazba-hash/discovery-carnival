import { ConfigError, getSecurityConfig } from './lib/config.mjs';
import { createPassSignature, hashIdentifier, verifyToken } from './lib/crypto.mjs';
import { db, DuplicateRegistrationError } from './lib/db.mjs';
import { getClientIp, jsonResponse, parseJsonBody, verifySameOrigin } from './lib/http.mjs';
import { validateRegistrationInput } from './lib/validation.mjs';

const MIN_HUMAN_FILL_MS = 1500;

export default async function handler(req, context) {
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const config = getSecurityConfig({ requireAdmin: false });

    if (!verifySameOrigin(req, config.allowedOrigin)) {
      return jsonResponse(403, { error: 'Cross-origin registration requests are blocked.' });
    }

    const parsed = await parseJsonBody(req);
    if (!parsed.ok) {
      return jsonResponse(parsed.status, { error: parsed.error });
    }
    const body = parsed.data;

    // Rate limit per client IP
    const ipHash = hashIdentifier(getClientIp(req, context), config.sessionSecret);
    const rateCheck = await db.checkAndIncrementRateLimit(`reg:${ipHash}`, {
      maxAttempts: 15,
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
    });
    if (!rateCheck.allowed) {
      return jsonResponse(
        429,
        {
          error: `Too many registration attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
        },
        { 'Retry-After': String(rateCheck.retryAfterSec) }
      );
    }

    // Verify signed form authorization token
    const tokenPayload = verifyToken(body?.formToken, config.sessionSecret);
    if (!tokenPayload || tokenPayload.purpose !== 'carnival-registration') {
      return jsonResponse(403, {
        error: 'Form verification token expired or invalid. Please refresh the form and try again.',
        code: 'INVALID_FORM_TOKEN',
      });
    }

    // Reject instant bot submissions
    const elapsedMs = Date.now() - Number(tokenPayload.iat || 0);
    if (elapsedMs < MIN_HUMAN_FILL_MS) {
      return jsonResponse(400, {
        error: 'Submission was too fast. Please review the form details and submit again.',
      });
    }

    // Verify human math challenge
    const providedAnswer = Number(String(body?.challengeAnswer ?? '').trim());
    if (!Number.isInteger(providedAnswer) || providedAnswer !== tokenPayload.expectedAnswer) {
      return jsonResponse(400, {
        error: 'Security verification answer is incorrect. Please check and try again.',
        errors: {
          challengeAnswer: 'Incorrect security answer. Please solve the addition check.',
        },
      });
    }

    // Strict input & business logic validation
    const validation = validateRegistrationInput(body);
    if (!validation.valid) {
      return jsonResponse(400, {
        error: validation.isBot
          ? 'Automated submission rejected.'
          : 'Please fix the highlighted fields in the registration form.',
        errors: validation.errors,
      });
    }

    const record = await db.createRegistration(validation.data, ipHash);
    const passSignature = createPassSignature(
      record.registrationCode,
      record.normalizedPhone,
      config.sessionSecret
    );

    await db.logAudit({
      eventType: 'REGISTRATION_CREATED',
      actor: 'public-portal',
      targetId: record.registrationCode,
      detail: `Registered ${record.participantName} (${record.classGrade}) from ${record.schoolName}`,
      ipHash,
    });

    return jsonResponse(201, {
      ok: true,
      message: 'Participant registration verified and saved successfully.',
      registration: {
        id: record.id,
        registrationCode: record.registrationCode,
        participantName: record.participantName,
        classGrade: record.classGrade,
        fatherName: record.fatherName,
        contactNumber: record.contactNumber,
        schoolName: record.schoolName,
        createdAt: record.createdAt,
        passSignature,
        event: {
          title: 'DISCOVERY CARNIVAL — Beyond the Classroom',
          school: 'Sri Sai Saraswathi Vidyaniketan School, Yousufguda, Hyderabad',
          date: '12th December',
          time: '5:00 PM – 8:00 PM',
          venue: 'Janapriya Apartments',
        },
      },
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    if (err instanceof DuplicateRegistrationError) {
      return jsonResponse(409, {
        error: err.message,
        code: 'DUPLICATE_REGISTRATION',
      });
    }
    console.error('Registration error:', err);
    return jsonResponse(500, {
      error: 'Could not save registration due to a server error. Please try again.',
    });
  }
}
