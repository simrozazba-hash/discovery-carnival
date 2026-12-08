export const ALLOWED_CLASSES = Object.freeze([
  'Playgroup',
  'Nursery',
  'LKG',
  'UKG',
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
  'Class 8',
  'Class 9',
  'Class 10',
  'Class 11',
  'Class 12',
]);

const NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,79}$/;
const SCHOOL_REGEX = /^[A-Za-z0-9][A-Za-z0-9 .,()&'/-]{1,119}$/;

export function collapseSpaces(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Normalizes an Indian mobile number into 10-digit canonical form + display format.
 */
export function normalizePhoneNumber(rawPhone) {
  if (typeof rawPhone !== 'string') return null;
  let digits = rawPhone.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+91')) {
    digits = digits.slice(3);
  } else if (digits.startsWith('91') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return null;
  }

  return {
    normalizedPhone: digits,
    contactNumber: `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`,
  };
}

/**
 * Validates and normalizes the Discovery Carnival registration payload.
 */
export function validateRegistrationInput(body) {
  const errors = {};

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, errors: { form: 'Invalid request payload.' } };
  }

  // Honeypot trap must remain empty
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return { valid: false, isBot: true, errors: { form: 'Automated submission rejected.' } };
  }

  const participantName = collapseSpaces(body.participantName);
  if (!participantName) {
    errors.participantName = 'Name of the Participant is required.';
  } else if (participantName.length < 2 || participantName.length > 80) {
    errors.participantName = 'Participant name must be between 2 and 80 characters.';
  } else if (!NAME_REGEX.test(participantName)) {
    errors.participantName =
      'Participant name may only contain letters, spaces, periods, hyphens, and apostrophes.';
  }

  const age = typeof body.age === 'number' ? body.age : Number(body.age);
  if (!Number.isInteger(age) || age < 2 || age > 18) {
    errors.age = 'Enter a valid age between 2 and 18 years.';
  }

  const classGrade = collapseSpaces(body.classGrade);
  if (!classGrade) {
    errors.classGrade = 'Class / Grade is required.';
  } else if (!ALLOWED_CLASSES.includes(classGrade)) {
    errors.classGrade = 'Please select a valid Class / Grade from the list.';
  }

  const fatherName = collapseSpaces(body.fatherName);
  if (!fatherName) {
    errors.fatherName = "Father's Name is required.";
  } else if (fatherName.length < 2 || fatherName.length > 80) {
    errors.fatherName = "Father's name must be between 2 and 80 characters.";
  } else if (!NAME_REGEX.test(fatherName)) {
    errors.fatherName =
      "Father's name may only contain letters, spaces, periods, hyphens, and apostrophes.";
  }

  const phoneParsed = normalizePhoneNumber(collapseSpaces(body.contactNumber));
  if (!collapseSpaces(body.contactNumber)) {
    errors.contactNumber = 'Contact Number is required.';
  } else if (!phoneParsed) {
    errors.contactNumber =
      'Enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).';
  }

  const schoolName = collapseSpaces(body.schoolName);
  if (!schoolName) {
    errors.schoolName = 'School Name is required.';
  } else if (schoolName.length < 2 || schoolName.length > 120) {
    errors.schoolName = 'School Name must be between 2 and 120 characters.';
  } else if (!SCHOOL_REGEX.test(schoolName)) {
    errors.schoolName = 'School Name contains unsupported characters.';
  }

  if (body.consent !== true) {
    errors.consent = 'Please confirm that the registration details are accurate.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      participantName,
      normalizedName: participantName.toLowerCase(),
      age,
      classGrade,
      fatherName,
      contactNumber: phoneParsed.contactNumber,
      normalizedPhone: phoneParsed.normalizedPhone,
      schoolName,
    },
  };
}

/**
 * Escapes CSV cell values and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR).
 */
export function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
