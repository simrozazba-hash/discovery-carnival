import { ConfigError } from './lib/config.mjs';
import { hashIdentifier } from './lib/crypto.mjs';
import { db } from './lib/db-vercel.mjs';
import { getClientIp, jsonResponse, parseJsonBody, requireAdminAuth } from './lib/http.mjs';
import { escapeCsvCell } from './lib/validation.mjs';

export default async function handler(req, context) {
  try {
    const requireCsrf = req.method !== 'GET';
    const auth = await requireAdminAuth(req, { requireCsrf });
    if (!auth.authenticated) {
      return jsonResponse(auth.status, { error: auth.error });
    }

    const url = new URL(req.url);
    const ipHash = hashIdentifier(getClientIp(req, context), auth.config.sessionSecret);

    if (req.method === 'GET') {
      const action = url.searchParams.get('action') || 'list';

      if (action === 'db-health') {
        const health = await db.checkHealth();
        return jsonResponse(200, { ok: true, health });
      }

      if (action === 'audit-logs') {
        const logs = await db.listAuditLogs(50);
        return jsonResponse(200, { ok: true, logs });
      }

      const search = url.searchParams.get('search') || '';
      const classGrade = url.searchParams.get('classGrade') || 'all';
      const status = url.searchParams.get('status') || 'all';

      if (action === 'export') {
        const rows = await db.listRegistrations({ search, classGrade, status });
        const headers = [
          'Registration Code',
          'Participant Name',
          'Age',
          'Class / Grade',
          "Father's Name",
          'Contact Number',
          'School Name',
          'Check-In Status',
          'Checked In At',
          'Registered At',
        ];
        const csvLines = [
          headers.map(escapeCsvCell).join(','),
          ...rows.map((r) =>
            [
              r.registrationCode,
              r.participantName,
              r.age || '',
              r.classGrade,
              r.fatherName,
              r.contactNumber,
              r.schoolName,
              r.checkedIn ? 'Checked In' : 'Pending',
              r.checkedInAt || '',
              r.createdAt,
            ]
              .map(escapeCsvCell)
              .join(',')
          ),
        ];

        await db.logAudit({
          eventType: 'ADMIN_EXPORT_CSV',
          actor: auth.session.sub,
          detail: `Exported ${rows.length} registration records to CSV.`,
          ipHash,
        });

        return new Response('\uFEFF' + csvLines.join('\r\n'), {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="discovery-carnival-registrations.csv"',
            'Cache-Control': 'no-store, private',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const allRegistrations = await db.listRegistrations();
      const filtered = await db.listRegistrations({ search, classGrade, status });

      const byClass = {};
      let checkedInCount = 0;
      for (const r of allRegistrations) {
        if (r.checkedIn) checkedInCount++;
        byClass[r.classGrade] = (byClass[r.classGrade] || 0) + 1;
      }

      return jsonResponse(200, {
        ok: true,
        stats: {
          total: allRegistrations.length,
          checkedIn: checkedInCount,
          pending: allRegistrations.length - checkedInCount,
          byClass,
        },
        registrations: filtered,
      });
    }

    if (req.method === 'PATCH') {
      const parsed = await parseJsonBody(req);
      if (!parsed.ok) {
        return jsonResponse(parsed.status, { error: parsed.error });
      }
      const { id, checkedIn } = parsed.data || {};
      if (typeof id !== 'string' || !id.trim() || typeof checkedIn !== 'boolean') {
        return jsonResponse(400, {
          error: 'Valid registration id and checkedIn boolean are required.',
        });
      }

      const updated = await db.setCheckInStatus(id.trim(), checkedIn, auth.session.sub);
      if (!updated) {
        return jsonResponse(404, { error: 'Registration record not found.' });
      }

      await db.logAudit({
        eventType: 'ADMIN_CHECKIN_UPDATE',
        actor: auth.session.sub,
        targetId: updated.registrationCode,
        detail: `${checkedIn ? 'Checked in' : 'Reverted check-in for'} ${updated.participantName}`,
        ipHash,
      });

      return jsonResponse(200, { ok: true, registration: updated });
    }

    if (req.method === 'DELETE') {
      const parsed = await parseJsonBody(req);
      if (!parsed.ok) {
        return jsonResponse(parsed.status, { error: parsed.error });
      }
      const id = parsed.data?.id;
      if (typeof id !== 'string' || !id.trim()) {
        return jsonResponse(400, { error: 'Valid registration id is required.' });
      }

      const deleted = await db.deleteRegistration(id.trim());
      if (!deleted) {
        return jsonResponse(404, { error: 'Registration record not found.' });
      }

      await db.logAudit({
        eventType: 'ADMIN_REGISTRATION_DELETED',
        actor: auth.session.sub,
        targetId: deleted.registrationCode,
        detail: `Deleted registration for ${deleted.participantName} (${deleted.classGrade})`,
        ipHash,
      });

      return jsonResponse(200, { ok: true, deletedId: deleted.id });
    }

    return jsonResponse(405, { error: 'Method not allowed.' });
  } catch (err) {
    if (err instanceof ConfigError) {
      return jsonResponse(503, { error: err.message });
    }
    console.error('Admin endpoint error:', err);
    return jsonResponse(500, { error: 'Admin operation failed.' });
  }
}
