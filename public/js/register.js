const NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,79}$/;
const SCHOOL_REGEX = /^[A-Za-z0-9][A-Za-z0-9 .,()&'/-]{1,119}$/;

let currentFormToken = '';

const tabRegister = document.getElementById('tab-register');
const tabVerify = document.getElementById('tab-verify');
const formSection = document.getElementById('registration-form-section');
const passSection = document.getElementById('pass-section');
const verifySection = document.getElementById('verify-pass-section');

const form = document.getElementById('registration-form');
const formAlert = document.getElementById('form-alert');
const submitBtn = document.getElementById('submit-btn');
const resetBtn = document.getElementById('reset-btn');
const challengeQuestionEl = document.getElementById('challenge-question');
const refreshChallengeBtn = document.getElementById('refresh-challenge');

const verifyForm = document.getElementById('verify-form');
const verifyAlert = document.getElementById('verify-alert');
const verifyResultEl = document.getElementById('verify-result');

function showAlert(el, type, message) {
  el.className = `alert alert-${type}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideAlert(el) {
  el.classList.add('hidden');
  el.textContent = '';
}

function clearFieldErrors() {
  for (const field of document.querySelectorAll('.field')) {
    field.classList.remove('has-error');
  }
  for (const err of document.querySelectorAll('.field-error')) {
    err.textContent = '';
  }
}

function setFieldError(fieldName, message) {
  const wrap = document.getElementById(`field-${fieldName}`);
  const errEl = document.getElementById(`err-${fieldName}`);
  if (wrap) wrap.classList.add('has-error');
  if (errEl) errEl.textContent = message;
}

function normalizePhoneClient(raw) {
  let digits = String(raw || '').replace(/[\s\-().]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function validateClientForm() {
  clearFieldErrors();
  let ok = true;

  const participantName = document.getElementById('participantName').value.trim().replace(/\s+/g, ' ');
  const classGrade = document.getElementById('classGrade').value.trim();
  const fatherName = document.getElementById('fatherName').value.trim().replace(/\s+/g, ' ');
  const contactNumber = document.getElementById('contactNumber').value.trim();
  const schoolName = document.getElementById('schoolName').value.trim().replace(/\s+/g, ' ');
  const challengeAnswer = document.getElementById('challengeAnswer').value.trim();
  const consent = document.getElementById('consent').checked;

  if (!participantName || participantName.length < 2 || !NAME_REGEX.test(participantName)) {
    setFieldError('participantName', 'Enter a valid participant name (letters and spaces only, 2-80 chars).');
    ok = false;
  }

  if (!classGrade) {
    setFieldError('classGrade', 'Please select Class / Grade.');
    ok = false;
  }

  if (!fatherName || fatherName.length < 2 || !NAME_REGEX.test(fatherName)) {
    setFieldError('fatherName', "Enter a valid Father's Name (letters and spaces only, 2-80 chars).");
    ok = false;
  }

  if (!normalizePhoneClient(contactNumber)) {
    setFieldError('contactNumber', 'Enter a valid 10-digit Indian mobile number (starting with 6-9).');
    ok = false;
  }

  if (!schoolName || schoolName.length < 2 || !SCHOOL_REGEX.test(schoolName)) {
    setFieldError('schoolName', 'Enter a valid School Name (2-120 characters).');
    ok = false;
  }

  if (!challengeAnswer || !/^\d+$/.test(challengeAnswer)) {
    setFieldError('challengeAnswer', 'Please solve the security verification question.');
    ok = false;
  }

  if (!consent) {
    setFieldError('consent', 'Please confirm that the participant details are accurate.');
    ok = false;
  }

  return {
    ok,
    payload: {
      participantName,
      classGrade,
      fatherName,
      contactNumber,
      schoolName,
      challengeAnswer,
      consent,
      website: document.getElementById('website').value,
      formToken: currentFormToken,
    },
  };
}

async function loadFormToken() {
  challengeQuestionEl.textContent = 'Loading security verification...';
  document.getElementById('challengeAnswer').value = '';
  try {
    const res = await fetch('/api/form-token', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
      showAlert(formAlert, 'error', data.error || 'Unable to initialize form security token.');
      challengeQuestionEl.textContent = 'Security token unavailable.';
      return;
    }
    currentFormToken = data.formToken;
    challengeQuestionEl.textContent = data.challengeQuestion;
  } catch {
    showAlert(formAlert, 'error', 'Network error while loading form security verification.');
    challengeQuestionEl.textContent = 'Could not load verification.';
  }
}

function renderIssuedPass(reg) {
  document.getElementById('pass-code').textContent = reg.registrationCode;
  document.getElementById('pass-name').textContent = reg.participantName;
  document.getElementById('pass-class').textContent = reg.classGrade;
  document.getElementById('pass-father').textContent = reg.fatherName;
  document.getElementById('pass-phone').textContent = reg.contactNumber;
  document.getElementById('pass-school').textContent = reg.schoolName;
  document.getElementById('pass-sig').textContent = reg.passSignature;

  formSection.classList.add('hidden');
  verifySection.classList.add('hidden');
  passSection.classList.remove('hidden');
}

function switchTab(mode) {
  if (mode === 'register') {
    tabRegister.classList.add('active');
    tabVerify.classList.remove('active');
    verifySection.classList.add('hidden');
    passSection.classList.add('hidden');
    formSection.classList.remove('hidden');
  } else {
    tabVerify.classList.add('active');
    tabRegister.classList.remove('active');
    formSection.classList.add('hidden');
    passSection.classList.add('hidden');
    verifySection.classList.remove('hidden');
  }
}

tabRegister.addEventListener('click', () => switchTab('register'));
tabVerify.addEventListener('click', () => switchTab('verify'));

document.getElementById('fill-sssvs').addEventListener('click', () => {
  document.getElementById('schoolName').value = 'Sri Sai Saraswathi Vidyaniketan School';
});

document.getElementById('fill-cygnets').addEventListener('click', () => {
  document.getElementById('schoolName').value = 'Cygnets Play & Pre School';
});

refreshChallengeBtn.addEventListener('click', loadFormToken);

resetBtn.addEventListener('click', () => {
  clearFieldErrors();
  hideAlert(formAlert);
  loadFormToken();
});

document.getElementById('print-pass-btn').addEventListener('click', () => {
  window.print();
});

document.getElementById('register-another-btn').addEventListener('click', () => {
  form.reset();
  clearFieldErrors();
  hideAlert(formAlert);
  passSection.classList.add('hidden');
  formSection.classList.remove('hidden');
  loadFormToken();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert(formAlert);

  if (!currentFormToken) {
    showAlert(formAlert, 'error', 'Security verification token is not ready. Refreshing...');
    await loadFormToken();
    return;
  }

  const check = validateClientForm();
  if (!check.ok) {
    showAlert(formAlert, 'error', 'Please review the highlighted fields before submitting.');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Verifying & Saving...';

  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(check.payload),
    });
    const data = await res.json();

    if (!res.ok) {
      if (data.errors && typeof data.errors === 'object') {
        for (const [key, msg] of Object.entries(data.errors)) {
          setFieldError(key, msg);
        }
      }
      showAlert(formAlert, 'error', data.error || 'Registration failed.');
      if (data.code === 'INVALID_FORM_TOKEN' || data.errors?.challengeAnswer) {
        await loadFormToken();
      }
      return;
    }

    renderIssuedPass(data.registration);
  } catch {
    showAlert(formAlert, 'error', 'Unable to reach registration server. Please try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Verify & Register Participant';
  }
});

function buildSafeVerifiedCard(reg) {
  verifyResultEl.textContent = '';

  const header = document.createElement('div');
  header.className = 'pass-header';

  const logo = document.createElement('img');
  logo.src = '/assets/school-logo.png';
  logo.alt = 'Sri Sai Saraswathi Vidyaniketan School Logo';
  logo.className = 'pass-header-logo';
  header.appendChild(logo);

  const info = document.createElement('div');
  const title = document.createElement('div');
  title.style.fontWeight = '800';
  title.style.color = 'var(--navy)';
  title.textContent = 'VERIFIED REGISTRATION PASS';
  const sub = document.createElement('div');
  sub.style.color = 'var(--muted)';
  sub.style.fontSize = '0.86rem';
  sub.textContent = reg.checkedIn
    ? `Checked In at Venue (${new Date(reg.checkedInAt).toLocaleString()})`
    : 'Status: Confirmed — Awaiting Venue Check-In (12th Dec, 5-8 PM)';
  info.appendChild(title);
  info.appendChild(sub);
  header.appendChild(info);

  const codeBox = document.createElement('div');
  codeBox.className = 'pass-code-box';
  const codeLabel = document.createElement('div');
  codeLabel.className = 'pass-code-label';
  codeLabel.textContent = 'Registration Code';
  const codeVal = document.createElement('div');
  codeVal.className = 'pass-code-value';
  codeVal.textContent = reg.registrationCode;
  codeBox.appendChild(codeLabel);
  codeBox.appendChild(codeVal);
  header.appendChild(codeBox);

  verifyResultEl.appendChild(header);

  const details = document.createElement('div');
  details.className = 'pass-details';
  const fields = [
    ['Name of the Participant', reg.participantName],
    ['Class / Grade', reg.classGrade],
    ["Father's Name", reg.fatherName],
    ['Contact Number', reg.maskedPhone],
    ['School Name', reg.schoolName],
    ['Entry Seal', reg.passSignature],
  ];
  for (const [label, value] of fields) {
    const item = document.createElement('div');
    const l = document.createElement('div');
    l.className = 'pass-item-label';
    l.textContent = label;
    const v = document.createElement('div');
    v.className = 'pass-item-value';
    v.textContent = value;
    item.appendChild(l);
    item.appendChild(v);
    details.appendChild(item);
  }
  verifyResultEl.appendChild(details);
  verifyResultEl.classList.remove('hidden');
}

verifyForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert(verifyAlert);
  verifyResultEl.classList.add('hidden');

  const code = document.getElementById('verify-code').value.trim().toUpperCase();
  const phone4 = document.getElementById('verify-phone4').value.trim();

  if (!/^DC-2026-[A-Z0-9]{6}$/.test(code) || !/^\d{4}$/.test(phone4)) {
    showAlert(
      verifyAlert,
      'error',
      'Enter a valid Registration Code (DC-2026-XXXXXX) and the last 4 digits of your registered mobile number.'
    );
    return;
  }

  try {
    const params = new URLSearchParams({ code, phone4 });
    const res = await fetch(`/api/verify-pass?${params.toString()}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
      showAlert(verifyAlert, 'error', data.error || 'Verification failed.');
      return;
    }
    showAlert(verifyAlert, 'success', 'Pass verified against official school database.');
    buildSafeVerifiedCard(data.registration);
  } catch {
    showAlert(verifyAlert, 'error', 'Network error while verifying pass.');
  }
});

loadFormToken();
