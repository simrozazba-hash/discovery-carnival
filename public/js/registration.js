const NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,79}$/;
const SCHOOL_REGEX = /^[A-Za-z0-9][A-Za-z0-9 .,()&'/-]{1,119}$/;

let currentFormToken = '';

const formSection = document.getElementById('registration-form-section');
const passSection = document.getElementById('pass-section');
const form = document.getElementById('registration-form');
const formAlert = document.getElementById('form-alert');
const submitBtn = document.getElementById('submit-btn');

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
  for (const error of document.querySelectorAll('.field-error')) {
    error.textContent = '';
  }
}

function setFieldError(fieldName, message) {
  const field = document.getElementById(`field-${fieldName}`);
  const error = document.getElementById(`err-${fieldName}`);
  if (field) field.classList.add('has-error');
  if (error) error.textContent = message;
}

function normalizePhoneClient(raw) {
  let digits = String(raw || '').replace(/[\s\-().]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function validateForm() {
  clearFieldErrors();
  let valid = true;

  const participantName = document.getElementById('participantName').value.trim().replace(/\s+/g, ' ');
  const ageValue = document.getElementById('age').value.trim();
  const age = Number(ageValue);
  const classGrade = document.getElementById('classGrade').value.trim();
  const fatherName = document.getElementById('fatherName').value.trim().replace(/\s+/g, ' ');
  const contactNumber = document.getElementById('contactNumber').value.trim();
  const schoolName = document.getElementById('schoolName').value.trim().replace(/\s+/g, ' ');
  const consent = document.getElementById('consent').checked;

  if (!participantName || participantName.length < 2 || !NAME_REGEX.test(participantName)) {
    setFieldError('participantName', 'Enter a valid participant name (2-80 characters).');
    valid = false;
  }
  if (!ageValue || !Number.isInteger(age) || age < 2 || age > 18) {
    setFieldError('age', 'Enter an age between 2 and 18 years.');
    valid = false;
  }
  if (!classGrade) {
    setFieldError('classGrade', 'Please select Class / Grade.');
    valid = false;
  }
  if (!fatherName || fatherName.length < 2 || !NAME_REGEX.test(fatherName)) {
    setFieldError('fatherName', "Enter a valid Father's Name (2-80 characters).");
    valid = false;
  }
  if (!normalizePhoneClient(contactNumber)) {
    setFieldError('contactNumber', 'Enter a valid 10-digit Indian mobile number.');
    valid = false;
  }
  if (!schoolName || schoolName.length < 2 || !SCHOOL_REGEX.test(schoolName)) {
    setFieldError('schoolName', 'Enter a valid School Name (2-120 characters).');
    valid = false;
  }
  if (!consent) {
    setFieldError('consent', 'Please confirm that the registration details are accurate.');
    valid = false;
  }

  return {
    valid,
    payload: {
      participantName,
      age,
      classGrade,
      fatherName,
      contactNumber,
      schoolName,
      consent,
      website: document.getElementById('website').value,
      formToken: currentFormToken,
    },
  };
}

async function loadFormToken() {
  currentFormToken = '';
  try {
    const response = await fetch('/api/form-token', { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.formToken) {
      showAlert(
        formAlert,
        'error',
        data.error || `Registration service returned HTTP ${response.status}. Please try again later.`
      );
      return;
    }
    currentFormToken = data.formToken;
  } catch {
    showAlert(formAlert, 'error', 'Network error while initializing registration.');
  }
}

function renderIssuedPass(registration) {
  document.getElementById('pass-code').textContent = registration.registrationCode;
  document.getElementById('pass-name').textContent = registration.participantName;
  document.getElementById('pass-age').textContent = `${registration.age} years`;
  document.getElementById('pass-class').textContent = registration.classGrade;
  document.getElementById('pass-father').textContent = registration.fatherName;
  document.getElementById('pass-phone').textContent = registration.contactNumber;
  document.getElementById('pass-school').textContent = registration.schoolName;
  document.getElementById('pass-sig').textContent = registration.passSignature;
  formSection.classList.add('hidden');
  passSection.classList.remove('hidden');
}

document.getElementById('fill-sssvs').addEventListener('click', () => {
  document.getElementById('schoolName').value = 'Sri Sai Saraswathi Vidyaniketan School';
});

document.getElementById('fill-cygnets').addEventListener('click', () => {
  document.getElementById('schoolName').value = 'Cygnets Play & Pre School';
});

document.getElementById('reset-btn').addEventListener('click', () => {
  clearFieldErrors();
  hideAlert(formAlert);
  loadFormToken();
});

document.getElementById('print-pass-btn').addEventListener('click', () => window.print());

document.getElementById('register-another-btn').addEventListener('click', () => {
  form.reset();
  clearFieldErrors();
  hideAlert(formAlert);
  passSection.classList.add('hidden');
  formSection.classList.remove('hidden');
  loadFormToken();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideAlert(formAlert);

  if (!currentFormToken) {
    showAlert(formAlert, 'error', 'Secure registration is not ready. Please try again.');
    await loadFormToken();
    return;
  }

  const check = validateForm();
  if (!check.valid) {
    showAlert(formAlert, 'error', 'Please review the highlighted fields.');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Saving Registration...';
  try {
    const response = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(check.payload),
    });
    const data = await response.json();
    if (!response.ok) {
      if (data.errors && typeof data.errors === 'object') {
        for (const [field, message] of Object.entries(data.errors)) {
          setFieldError(field, message);
        }
      }
      showAlert(formAlert, 'error', data.error || 'Registration failed.');
      if (data.code === 'INVALID_FORM_TOKEN') await loadFormToken();
      return;
    }
    renderIssuedPass(data.registration);
  } catch {
    showAlert(formAlert, 'error', 'Unable to reach the registration server. Please try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Register Participant';
  }
});

loadFormToken();