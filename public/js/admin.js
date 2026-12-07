let csrfToken = '';
let currentUser = '';

const loginSection = document.getElementById('login-section');
const dashboardSection = document.getElementById('dashboard-section');
const logoutBtn = document.getElementById('logout-btn');
const loginForm = document.getElementById('login-form');
const loginAlert = document.getElementById('login-alert');
const adminAlert = document.getElementById('admin-alert');
const passwordChangeForm = document.getElementById('password-change-form');
const passwordChangeAlert = document.getElementById('password-change-alert');
const dbHealthText = document.getElementById('db-health-text');
const dbHealthBar = document.getElementById('db-health-bar');
const sessionUserPill = document.getElementById('session-user-pill');

const searchInput = document.getElementById('search-input');
const filterClass = document.getElementById('filter-class');
const filterStatus = document.getElementById('filter-status');
const tbody = document.getElementById('registrations-tbody');
const auditTbody = document.getElementById('audit-tbody');

function showAlert(el, type, message) {
  el.className = `alert alert-${type}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideAlert(el) {
  el.classList.add('hidden');
  el.textContent = '';
}

function setAuthenticatedView(authenticated, username = '') {
  currentUser = username;
  if (authenticated) {
    loginSection.classList.add('hidden');
    dashboardSection.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
    sessionUserPill.textContent = `Signed in: ${username}`;
  } else {
    csrfToken = '';
    dashboardSection.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    loginSection.classList.remove('hidden');
  }
}

async function checkSession() {
  try {
    const res = await fetch('/api/auth', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok && data.authenticated) {
      csrfToken = data.csrfToken;
      setAuthenticatedView(true, data.username);
      await Promise.all([loadDbHealth(), loadRegistrations(), loadAuditLogs()]);
    } else {
      setAuthenticatedView(false);
    }
  } catch {
    setAuthenticatedView(false);
  }
}

async function loadDbHealth() {
  dbHealthText.textContent = 'Checking database connection...';
  try {
    const res = await fetch('/api/admin?action=db-health', { cache: 'no-store' });
    if (res.status === 401) {
      setAuthenticatedView(false);
      return;
    }
    const data = await res.json();
    if (!res.ok || !data.health?.ok) {
      dbHealthBar.style.borderLeftColor = 'var(--crimson)';
      dbHealthText.textContent = data.error || 'Database health check failed!';
      return;
    }
    const h = data.health;
    dbHealthBar.style.borderLeftColor = 'var(--emerald)';
    dbHealthText.textContent = `${h.backend.toUpperCase()} verified (${h.latencyMs} ms) — ${h.storageNote}`;
  } catch {
    dbHealthBar.style.borderLeftColor = 'var(--crimson)';
    dbHealthText.textContent = 'Unable to reach database health endpoint.';
  }
}

function renderRegistrations(registrations, stats) {
  document.getElementById('stat-total').textContent = String(stats.total);
  document.getElementById('stat-checked').textContent = String(stats.checkedIn);
  document.getElementById('stat-pending').textContent = String(stats.pending);

  const uniqueSchools = new Set(registrations.map((r) => r.schoolName.toLowerCase()));
  document.getElementById('stat-schools').textContent = String(uniqueSchools.size);

  tbody.textContent = '';

  if (registrations.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.style.textAlign = 'center';
    td.style.color = 'var(--muted)';
    td.textContent = 'No student registrations match the current filters.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const r of registrations) {
    const tr = document.createElement('tr');

    const cells = [
      r.registrationCode,
      r.participantName,
      r.classGrade,
      r.fatherName,
      r.contactNumber,
      r.schoolName,
    ];

    for (let i = 0; i < cells.length; i++) {
      const td = document.createElement('td');
      td.textContent = cells[i];
      if (i === 0) {
        td.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        td.style.fontWeight = '700';
      }
      tr.appendChild(td);
    }

    // Status pill
    const statusTd = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `status-pill ${r.checkedIn ? 'checked' : 'pending'}`;
    pill.textContent = r.checkedIn ? 'Checked In' : 'Pending';
    statusTd.appendChild(pill);
    tr.appendChild(statusTd);

    // Created timestamp
    const timeTd = document.createElement('td');
    timeTd.textContent = new Date(r.createdAt).toLocaleString();
    tr.appendChild(timeTd);

    // Actions
    const actTd = document.createElement('td');
    actTd.style.display = 'flex';
    actTd.style.gap = '6px';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `btn btn-sm ${r.checkedIn ? 'btn-secondary' : 'btn-success'}`;
    toggleBtn.textContent = r.checkedIn ? 'Undo' : 'Check In';
    toggleBtn.addEventListener('click', () => handleCheckInToggle(r.id, !r.checkedIn));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => handleDelete(r.id, r.participantName));

    actTd.appendChild(toggleBtn);
    actTd.appendChild(delBtn);
    tr.appendChild(actTd);

    tbody.appendChild(tr);
  }
}

async function loadRegistrations() {
  const params = new URLSearchParams({
    search: searchInput.value.trim(),
    classGrade: filterClass.value,
    status: filterStatus.value,
  });

  try {
    const res = await fetch(`/api/admin?${params.toString()}`, { cache: 'no-store' });
    if (res.status === 401) {
      setAuthenticatedView(false);
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      showAlert(adminAlert, 'error', data.error || 'Failed to load registrations.');
      return;
    }
    renderRegistrations(data.registrations, data.stats);
  } catch {
    showAlert(adminAlert, 'error', 'Network error loading registrations.');
  }
}

async function loadAuditLogs() {
  try {
    const res = await fetch('/api/admin?action=audit-logs', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    auditTbody.textContent = '';

    if (!data.logs || data.logs.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.style.textAlign = 'center';
      td.style.color = 'var(--muted)';
      td.textContent = 'No audit events recorded yet.';
      tr.appendChild(td);
      auditTbody.appendChild(tr);
      return;
    }

    for (const log of data.logs) {
      const tr = document.createElement('tr');
      const vals = [
        new Date(log.createdAt).toLocaleString(),
        log.eventType,
        log.actor,
        log.targetId || '-',
        log.detail,
      ];
      for (const v of vals) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.appendChild(td);
      }
      auditTbody.appendChild(tr);
    }
  } catch {
    // Non-blocking audit fetch
  }
}

async function handleCheckInToggle(id, checkedIn) {
  hideAlert(adminAlert);
  try {
    const res = await fetch('/api/admin', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ id, checkedIn }),
    });
    const data = await res.json();
    if (res.status === 401) {
      setAuthenticatedView(false);
      return;
    }
    if (!res.ok) {
      showAlert(adminAlert, 'error', data.error || 'Unable to update check-in status.');
      return;
    }
    await Promise.all([loadRegistrations(), loadAuditLogs()]);
  } catch {
    showAlert(adminAlert, 'error', 'Network error while updating check-in status.');
  }
}

async function handleDelete(id, name) {
  if (!window.confirm(`Delete registration for "${name}"? This cannot be undone.`)) {
    return;
  }
  hideAlert(adminAlert);
  try {
    const res = await fetch('/api/admin', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ id }),
    });
    const data = await res.json();
    if (res.status === 401) {
      setAuthenticatedView(false);
      return;
    }
    if (!res.ok) {
      showAlert(adminAlert, 'error', data.error || 'Unable to delete registration.');
      return;
    }
    showAlert(adminAlert, 'success', `Deleted registration for ${name}.`);
    await Promise.all([loadRegistrations(), loadAuditLogs()]);
  } catch {
    showAlert(adminAlert, 'error', 'Network error while deleting registration.');
  }
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert(loginAlert);

  const username = document.getElementById('admin-username').value.trim();
  const password = document.getElementById('admin-password').value;

  if (!username || !password) {
    showAlert(loginAlert, 'error', 'Enter both admin username and password.');
    return;
  }

  const btn = document.getElementById('login-submit-btn');
  btn.disabled = true;
  btn.textContent = 'Verifying Credentials...';

  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      showAlert(loginAlert, 'error', data.error || 'Authentication failed.');
      return;
    }

    csrfToken = data.csrfToken;
    document.getElementById('admin-password').value = '';
    setAuthenticatedView(true, data.username);
    await Promise.all([loadDbHealth(), loadRegistrations(), loadAuditLogs()]);
  } catch {
    showAlert(loginAlert, 'error', 'Network error during authentication.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In to Admin Portal';
  }
});

passwordChangeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert(passwordChangeAlert);

  const currentPassword = document.getElementById('current-admin-password').value;
  const newPassword = document.getElementById('new-admin-password').value;
  const confirmPassword = document.getElementById('confirm-admin-password').value;
  if (newPassword.length < 8 || newPassword.length > 256) {
    showAlert(passwordChangeAlert, 'error', 'The new password must be between 8 and 256 characters.');
    return;
  }
  if (newPassword !== confirmPassword) {
    showAlert(passwordChangeAlert, 'error', 'The new passwords do not match.');
    return;
  }

  const button = document.getElementById('change-password-submit');
  button.disabled = true;
  button.textContent = 'Updating Password...';
  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        action: 'change-password',
        currentPassword,
        newPassword,
        confirmPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401) setAuthenticatedView(false);
      showAlert(passwordChangeAlert, 'error', data.error || 'Unable to change password.');
      return;
    }

    passwordChangeForm.reset();
    setAuthenticatedView(false);
    showAlert(loginAlert, 'success', data.message);
  } catch {
    showAlert(passwordChangeAlert, 'error', 'Network error while changing password.');
  } finally {
    button.disabled = false;
    button.textContent = 'Update Password';
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ action: 'logout' }),
    });
  } finally {
    setAuthenticatedView(false);
  }
});

let searchTimer = null;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadRegistrations, 250);
});
filterClass.addEventListener('change', loadRegistrations);
filterStatus.addEventListener('change', loadRegistrations);
document.getElementById('refresh-table-btn').addEventListener('click', loadRegistrations);
document.getElementById('recheck-db-btn').addEventListener('click', loadDbHealth);
document.getElementById('refresh-audit-btn').addEventListener('click', loadAuditLogs);

document.getElementById('export-csv-btn').addEventListener('click', () => {
  const params = new URLSearchParams({
    action: 'export',
    search: searchInput.value.trim(),
    classGrade: filterClass.value,
    status: filterStatus.value,
  });
  window.location.href = `/api/admin?${params.toString()}`;
});

checkSession();
