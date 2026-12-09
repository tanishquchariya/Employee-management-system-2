import { Employee, EmploymentStatus } from '../types/employee';
import { Department } from '../types/department';
import { VALID_STATUS_TRANSITIONS, CREATABLE_STATUSES, employmentStateProblems } from './employmentState';

export { VALID_STATUS_TRANSITIONS };

/**
 * Standard Email Format Validator
 * Uses RFC-compliant email regex pattern.
 */
export const validateEmailFormat = (email: string): { isValid: boolean; error?: string } => {
  if (!email || typeof email !== 'string') {
    return { isValid: false, error: 'Email address is required.' };
  }

  const trimmed = email.trim();
  if (trimmed.length === 0) {
    return { isValid: false, error: 'Email address cannot be empty.' };
  }

  // RFC 5322 compliant regex for standard email addresses
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(trimmed)) {
    return { isValid: false, error: 'Please enter a valid email address (e.g. user@company.com).' };
  }

  return { isValid: true };
};

/**
 * Validates whether an email address is unique within the existing employee directory.
 */
export const validateEmailUniqueness = (
  email: string,
  currentEmployeeId?: string,
  existingEmployees: Employee[] = []
): { isUnique: boolean; error?: string } => {
  const normalized = email.trim().toLowerCase();
  
  const duplicate = existingEmployees.find(
    (emp) => emp.email.trim().toLowerCase() === normalized && emp.id !== currentEmployeeId
  );

  if (duplicate) {
    return {
      isUnique: false,
      error: `The email address '${email}' is already registered to ${duplicate.fullName} (${duplicate.employeeCode}).`,
    };
  }

  return { isUnique: true };
};

/**
 * Combined Single Reusable Email Validator (Format + Uniqueness)
 */
export const validateEmployeeEmail = (
  email: string,
  currentEmployeeId?: string,
  existingEmployees: Employee[] = []
): { isValid: boolean; error?: string } => {
  const formatResult = validateEmailFormat(email);
  if (!formatResult.isValid) {
    return formatResult;
  }

  const uniquenessResult = validateEmailUniqueness(email, currentEmployeeId, existingEmployees);
  if (!uniquenessResult.isUnique) {
    return { isValid: false, error: uniquenessResult.error };
  }

  return { isValid: true };
};

export const validateStatusTransition = (
  currentStatus: EmploymentStatus,
  newStatus: EmploymentStatus
): { isValid: boolean; error?: string } => {
  if (currentStatus === newStatus) {
    return { isValid: true };
  }

  const allowedTransitions = VALID_STATUS_TRANSITIONS[currentStatus] || [];
  if (!allowedTransitions.includes(newStatus)) {
    return {
      isValid: false,
      error: `Invalid status transition from '${currentStatus}' to '${newStatus}'. ${
        currentStatus === 'Separated'
          ? 'Separated is final; a rehire is a new employee record.'
          : `Allowed transitions from ${currentStatus}: ${allowedTransitions.join(', ')}.`
      }`,
    };
  }

  return { isValid: true };
};

/**
 * Validates department existence and maps department name/ID to a valid Department object.
 */
export const validateDepartmentExists = (
  deptIdOrName: string,
  departments: Department[] = []
): { department: Department | null; error?: string } => {
  if (!deptIdOrName) {
    return { department: null, error: 'Department is required.' };
  }

  const query = deptIdOrName.trim().toLowerCase();

  // 1. Try exact ID match
  let match = departments.find((d) => d.id === deptIdOrName);

  // 2. Try exact or fuzzy Name match
  if (!match) {
    match = departments.find(
      (d) => d.name.toLowerCase() === query || d.code.toLowerCase() === query
    );
  }

  // 3. Try partial name match (e.g. "Engineering" vs "Engineering & IT")
  if (!match) {
    match = departments.find(
      (d) => d.name.toLowerCase().includes(query) || query.includes(d.name.toLowerCase())
    );
  }

  if (!match) {
    return {
      department: null,
      error: `Department '${deptIdOrName}' not found in organization records.`,
    };
  }

  return { department: match };
};

/**
 * CSV Import Row Validation Result
 */
export interface CSVRowValidationResult {
  rowIndex: number;
  isValid: boolean;
  errors: string[];
  rowData?: Partial<Employee>;
}

/**
 * Robust CSV tokenizer that preserves quoted fields with commas.
 */
export const parseCSVLine = (line: string): string[] => {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
};

/**
 * Validates a single row during CSV Import.
 *
 * Checks only what the file itself can prove: format, required fields and
 * duplicates within the file. Uniqueness against existing employees is the
 * server's call — the client never holds the full directory.
 */
export const validateCSVImportRow = (
  rawObj: Record<string, string>,
  rowIndex: number,
  departments: Department[] = [],
  seenEmailsInBatch: Set<string> = new Set()
): CSVRowValidationResult => {
  const errors: string[] = [];

  const firstName = rawObj.FirstName || rawObj.firstName || rawObj['First Name'] || '';
  const lastName = rawObj.LastName || rawObj.lastName || rawObj['Last Name'] || '';
  const email = rawObj.Email || rawObj.email || rawObj['Email Address'] || '';
  const rawDept = rawObj.Department || rawObj.department || rawObj['Department Name'] || '';
  const designation = rawObj.Designation || rawObj.designation || rawObj.Title || rawObj.Role || '';
  // Blank stays blank: no placeholder phone or salary is invented for a row.
  const phone = rawObj.Phone || rawObj.phone || rawObj['Phone Number'] || '';
  const rawType = rawObj.EmploymentType || rawObj.employmentType || rawObj['Employment Type'] || '';
  const rawStatus = rawObj.Status || rawObj.status || '';
  const rawSalary = rawObj.BaseSalary || rawObj.baseSalary || rawObj.Salary || '';
  const joinDate = (rawObj.JoinDate || rawObj.joinDate || rawObj['Join Date'] || '').trim();
  const exitDate = (rawObj.ExitDate || rawObj.exitDate || rawObj['Exit Date'] || rawObj['Last Working Day'] || '').trim();
  const resignationDate = (rawObj.ResignationDate || rawObj.resignationDate || rawObj['Resignation Date'] || '').trim();
  const rawNotice = (rawObj.NoticePeriodDays || rawObj.noticePeriodDays || rawObj['Notice Period Days'] || '').trim();
  const rawProbation = (rawObj.Probation || rawObj.isProbation || rawObj['On Probation'] || '').trim().toLowerCase();
  const probationEndDate = (rawObj.ProbationEndDate || rawObj.probationEndDate || rawObj['Probation End Date'] || '').trim();
  const confirmationDate = (rawObj.ConfirmationDate || rawObj.confirmationDate || rawObj['Confirmation Date'] || '').trim();
  const rawAllocation = (rawObj.Allocation || rawObj.allocationStatus || rawObj['Allocation Status'] || '').trim();
  // Was `|| 'San Francisco, CA'`: an imported row with no location was filed
  // as being in California.
  const location = rawObj.Location || rawObj.location || '';

  // 1. Required Fields Check
  if (!firstName.trim()) errors.push('First Name is required');
  if (!lastName.trim()) errors.push('Last Name is required');
  if (!email.trim()) errors.push('Email is required');

  // 2. Email Validation (Format + DB Duplicate + Batch Duplicate)
  if (email.trim()) {
    const emailCheck = validateEmailFormat(email);
    if (!emailCheck.isValid) {
      errors.push(emailCheck.error!);
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (seenEmailsInBatch.has(normalizedEmail)) {
      errors.push(`Duplicate email '${email}' found multiple times within the CSV file.`);
    } else {
      seenEmailsInBatch.add(normalizedEmail);
    }
  }

  // 3. Department Mapping Check
  let mappedDept: Department | null = null;
  if (rawDept.trim()) {
    const deptCheck = validateDepartmentExists(rawDept, departments);
    if (!deptCheck.department) {
      errors.push(deptCheck.error!);
    } else {
      mappedDept = deptCheck.department;
    }
  } else {
    /*
     * No default department. This assigned the row to whichever department
     * sorted first, so a spreadsheet with a blank department column silently
     * loaded the entire import into one team and distorted its headcount,
     * budget and every department-scoped view.
     */
    errors.push('Department is required.');
  }

  /*
   * An unparseable salary is an ERROR, not an 85000 salary.
   *
   * A typo in a spreadsheet cell — a stray currency symbol, a transposed
   * column — became a real compensation figure that nobody chose, on a record
   * payroll is calculated from. The importer now reports the row instead.
   */
  const cleanSalary = parseFloat(String(rawSalary).replace(/[^0-9.]/g, ''));
  if (!String(rawSalary).trim()) {
    errors.push('Base salary is required.');
  } else if (isNaN(cleanSalary)) {
    errors.push(`Base salary "${rawSalary}" is not a number.`);
  } else if (cleanSalary < 1000) {
    errors.push(`Base salary "${rawSalary}" is below the minimum of 1000.`);
  }
  const baseSalary = cleanSalary;

  const EMPLOYMENT_TYPES = ['Full-Time', 'Part-Time', 'Contract', 'Intern'];
  if (!rawType) errors.push('Employment type is required.');
  else if (!EMPLOYMENT_TYPES.includes(rawType)) errors.push(`Employment type "${rawType}" must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) errors.push('Join date is required (YYYY-MM-DD).');

  // Status, when given, must be one a new record can start with; blank means Active.
  const status = (rawStatus || 'Active') as EmploymentStatus;
  if (!CREATABLE_STATUSES.includes(status)) {
    errors.push(`Status "${rawStatus}" cannot be imported; use one of: ${CREATABLE_STATUSES.join(', ')}.`);
  }
  if (rawAllocation) {
    errors.push('Allocation is derived from project assignments and cannot be imported; leave the Allocation column out.');
  }
  if (rawProbation && !['yes', 'no', 'true', 'false'].includes(rawProbation)) {
    errors.push(`Probation "${rawProbation}" must be Yes or No.`);
  }
  const noticePeriodDays = rawNotice === '' ? null : Number(rawNotice);
  const employment = {
    status,
    joinDate,
    exitDate: exitDate || null,
    resignationDate: resignationDate || null,
    noticePeriodDays,
    isProbation: rawProbation === 'yes' || rawProbation === 'true',
    probationEndDate: probationEndDate || null,
    confirmationDate: confirmationDate || null,
  };
  if (CREATABLE_STATUSES.includes(status)) {
    Object.values(employmentStateProblems(employment)).forEach((message) => errors.push(message));
  }

  if (errors.length > 0) {
    return {
      rowIndex,
      isValid: false,
      errors,
    };
  }

  const rowData: Partial<Employee> = {
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    fullName: `${firstName.trim()} ${lastName.trim()}`,
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    departmentId: mappedDept?.id ?? '',
    departmentName: mappedDept?.name ?? '',
    designation: designation.trim(),
    role: designation.trim(),
    employmentType: rawType as Employee['employmentType'],
    ...employment,
    baseSalary,
    location: location.trim(),
  };

  return {
    rowIndex,
    isValid: true,
    errors: [],
    rowData,
  };
};

/**
 * Consistent sorting helper for Employee lists
 */
export const sortEmployees = (
  employeesList: Employee[],
  sortBy: string = 'fullName',
  sortOrder: 'asc' | 'desc' = 'asc'
): Employee[] => {
  return [...employeesList].sort((a, b) => {
    /* Sorted on scalar fields; `<` compares whatever the field holds, as before. */
    let valA = (a[sortBy as keyof Employee] ?? '') as string | number;
    let valB = (b[sortBy as keyof Employee] ?? '') as string | number;

    if (typeof valA === 'string') valA = valA.toLowerCase();
    if (typeof valB === 'string') valB = valB.toLowerCase();

    if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
    if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
    return 0;
  });
};
