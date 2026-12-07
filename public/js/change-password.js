let csrfToken = '';

const form = document.getElementById('password-page-form');
const alertBox = document.getElementById('password-page-alert');
const logoutButton = document.getElementById('password-page-logout');

function showAlert(type, message) {
  alertBox.className = `alert alert-${type}`;
  alertBox.textContent = message;
  alertBox.classList.remove('hidden');
}

async function loadAdminSession() {
  try {
    const response = await fetch('/api/auth', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.authenticated) {
      window.location.replace('/admin.html');
      return;
    }
    csrfToken = data.csrfToken;
    alertBox.classList.add('hidden');
    form.classList.remove('hidden');
    logoutButton.classList.remove('hidden');
  } catch {
    showAlert('error', 'Unable to verify the admin session. Return to the admin sign-in page.');
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showAlert('info', '');

  const currentPassword = document.getElementById('current-admin-password').value;
  const newPassword = document.getElementById('new-admin-password').value;
  const confirmPassword = document.getElementById('confirm-admin-password').value;
  if (newPassword.length < 8 || newPassword.length > 256) {
    showAlert('error', 'The new password must be between 8 and 256 characters.');
    return;
  }
  if (newPassword !== confirmPassword) {
    showAlert('error', 'The new passwords do not match.');
    return;
  }

  const button = document.getElementById('password-page-submit');
  button.disabled = true;
  button.textContent = 'Updating Password...';
  try {
    const response = await fetch('/api/auth', {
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
    const data = await response.json();
    if (!response.ok) {
      showAlert('error', data.error || 'Unable to change password.');
      return;
    }

    form.reset();
    csrfToken = '';
    form.classList.add('hidden');
    logoutButton.classList.add('hidden');
    showAlert('success', `${data.message} Return to the admin dashboard to sign in.`);
  } catch {
    showAlert('error', 'Network error while changing the password.');
  } finally {
    button.disabled = false;
    button.textContent = 'Update Password';
  }
});

logoutButton.addEventListener('click', async () => {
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
    window.location.replace('/admin.html');
  }
});

loadAdminSession();