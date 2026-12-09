import React, { useState } from 'react';
import { todayKey } from '../../../config/locale';
import {
  User,
  Briefcase,
  PhoneCall,
  IndianRupee,
  Save,
} from 'lucide-react';
import { Drawer } from '../../../components/ui/Drawer';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Employee, EmergencyContact, EmploymentStatus, SEPARATION_REASONS } from '../../../types/employee';
import { EmployeeProjects } from './EmployeeProjects';
import { VALID_STATUS_TRANSITIONS, CREATABLE_STATUSES, employmentStateProblems } from '../../../utils/employmentState';
import { Department } from '../../../types/department';
import { useToast } from '../../../context/ToastContext';
import { employeeSchema } from '../employeeFormSchema';
import { useAuth } from '../../../context/AuthContext';
import { PERMISSIONS } from '../../../config/permissions';
import { errorMessage } from '../../../lib/errorHandler';

interface EmployeeEditDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  employee: Employee | null; // null if creating a new employee
  departments: Department[];
  onSave: (employeeData: Partial<Employee>) => Promise<void>;
}

/**
 * A blank new-hire form.
 *
 * Every field below used to be pre-filled with a plausible value:
 * `location: 'San Francisco, CA'`, `workShift: '... EST'`, `baseSalary: 85000`,
 * `designation: 'Software Engineer'`, `skills: ['TypeScript', 'React']`,
 * `dateOfBirth: '1995-01-01'`, `bloodGroup: 'O+'`, `bankName: 'JPMorgan Chase'`,
 * `accountNumber: '**** **** 4821'` and `ifsc: '021000021'` (a US ABA routing
 * number sitting under an IFSC label). An HR user who created an employee
 * without visiting every tab filed all of it as fact.
 *
 * Only genuinely neutral values are kept: a new hire is Active and Full-Time,
 * paid monthly, and joining today unless told otherwise.
 *
 * Defined once. The same literal block was repeated in the useState
 * initialiser and in the reset path, so the two could drift apart.
 */
type FormTab = 'personal' | 'professional' | 'emergency' | 'payroll';

const FORM_TABS: { id: FormTab; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'personal', label: 'Personal', Icon: User },
  { id: 'professional', label: 'Professional', Icon: Briefcase },
  { id: 'emergency', label: 'Emergency', Icon: PhoneCall },
  { id: 'payroll', label: 'Payroll', Icon: IndianRupee },
];

const PROFESSIONAL_FIELDS = new Set([
  'departmentId', 'designation', 'employmentType', 'status', 'joinDate', 'separationReason', 'resignationDate',
  'exitDate', 'allocationStatus', 'noticePeriodDays', 'isProbation', 'probationEndDate', 'confirmationDate',
  'location', 'workShift', 'skills', 'managerId',
]);
const PAYROLL_FIELDS = new Set(['baseSalary', 'payFrequency', 'bankName', 'accountNumber', 'ifsc', 'pan', 'aadhaar', 'uan']);

function tabOfField(field: string): FormTab {
  if (field.startsWith('emergency')) return 'emergency';
  if (PROFESSIONAL_FIELDS.has(field)) return 'professional';
  if (PAYROLL_FIELDS.has(field)) return 'payroll';
  return 'personal';
}

/* Statutory identifiers the API requires for a new hire (createEmployeeSchema). */
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
// 12 digits not starting 0/1, or just the last 4 (only those are stored).
const AADHAAR_PATTERN = /^(?:[2-9]\d{11}|\d{4})$/;
const UAN_PATTERN = /^\d{12}$/;

function newHireProblems(form: Partial<Employee>, statutory: { pan: string; aadhaar: string; uan: string }) {
  const problems: Record<string, string> = {};
  if (!PAN_PATTERN.test(statutory.pan.trim().toUpperCase())) problems.pan = 'PAN is required (5 letters, 4 digits, a letter).';
  if (!AADHAAR_PATTERN.test(statutory.aadhaar.replace(/\s/g, ''))) problems.aadhaar = 'Enter the 12-digit Aadhaar number, or just its last 4 digits. Only the last 4 are stored.';
  if (statutory.uan.trim() && !UAN_PATTERN.test(statutory.uan.trim())) problems.uan = 'UAN must be exactly 12 digits.';
  if (!IFSC_PATTERN.test(String(form.ifsc ?? '').trim().toUpperCase())) problems.ifsc = 'IFSC is required so salary can be paid (e.g. SBIN0001234).';
  return problems;
}

function blankEmployeeForm(): Partial<Employee> {
  return {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    gender: undefined,
    dateOfBirth: '',
    maritalStatus: '',
    bloodGroup: '',
    address: '',
    departmentId: '',
    designation: '',
    role: '',
    employmentType: 'Full-Time',
    status: 'Active',
    joinDate: todayKey(),
    // Derived by the server from project assignments; never sent.
    allocationStatus: null,
    isProbation: false,
    probationEndDate: null,
    confirmationDate: null,
    noticePeriodDays: null,
    exitDate: null,
    resignationDate: null,
    separationReason: null,
    location: '',
    workShift: '',
    baseSalary: undefined,
    skills: [],
    emergencyContact: {
      name: '',
      relationship: '',
      phone: '',
      alternatePhone: '',
      address: '',
    },
    bankName: '',
    accountNumber: '',
    ifsc: '',
    payFrequency: 'Monthly',
    notes: '',
  } as Partial<Employee>;
}

export const EmployeeEditDrawer: React.FC<EmployeeEditDrawerProps> = ({
  isOpen,
  onClose,
  employee,
  departments,
  onSave,
}) => {
  const { addToast } = useToast();
  const { hasPermission } = useAuth();
  /*
   * Compensation, bank and statutory fields are withheld from an editor without
   * employees.view_salary, so on an existing record they are neither shown nor
   * required here (the API refuses a change to them). A new hire needs them.
   */
  const payrollEditable = !employee || hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<FormTab>('personal');
  // New hires only: existing records keep their identifiers read-only here.
  const [statutory, setStatutory] = useState({ pan: '', aadhaar: '', uan: '' });

  // Form State
  const [formData, setFormData] = useState<Partial<Employee>>(() => blankEmployeeForm());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [skillsInput, setSkillsInput] = useState('');
  const [prevKey, setPrevKey] = useState<string>('');

  const currentKey = `${isOpen ? 'open' : 'closed'}_${employee ? employee.id : 'new'}`;
  if (currentKey !== prevKey) {
    setPrevKey(currentKey);
    if (employee) {
      setFormData({
        ...employee,
        emergencyContact: {
          name: employee.emergencyContact?.name || '',
          // Was `|| 'Family'`, which wrote a relationship nobody stated back
          // to the record on the next save.
          relationship: employee.emergencyContact?.relationship || '',
          phone: employee.emergencyContact?.phone || '',
          alternatePhone: employee.emergencyContact?.alternatePhone || '',
          address: employee.emergencyContact?.address || '',
        },
      });
      setSkillsInput(employee.skills?.join(', ') || '');
    } else {
      setFormData(blankEmployeeForm());
      setSkillsInput('');
      setStatutory({ pan: '', aadhaar: '', uan: '' });
    }
    setErrors({});
    setActiveTab('personal');
  }

  const handleChange = <K extends keyof Employee>(field: K, value: Partial<Employee>[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  /* Leaving Notice Period/Separated for a working status drops the dates that no longer apply. */
  const handleStatusChange = (next: EmploymentStatus) => {
    setFormData((prev) => {
      const out: Partial<Employee> = { ...prev, status: next };
      if (next === 'Active' || next === 'On Leave') {
        out.exitDate = null;
        out.resignationDate = null;
        out.separationReason = null;
      } else if (next === 'Notice Period') {
        out.separationReason = null;
      } else if (next === 'Separated') {
        out.isProbation = false;
      }
      return out;
    });
  };

  const statusOptions: EmploymentStatus[] = employee
    ? [employee.status, ...(VALID_STATUS_TRANSITIONS[employee.status] ?? [])]
    : CREATABLE_STATUSES;

  /* The contact is filled in one field at a time, so it is incomplete until the
   * user has typed every part; the form state still holds it as a contact. */
  const handleEmergencyChange = (field: keyof EmergencyContact, value: string) => {
    setFormData((prev) => ({
      ...prev,
      emergencyContact: {
        ...prev.emergencyContact,
        [field]: value,
      } as EmergencyContact,
    }));
  };

  /**
   * ─────────────────────────────────────────────────────────────────────────
   * THE RULES THIS FORM NOW ENFORCES CAME FROM A FILE NOTHING IMPORTED.
   *
   * `AddEditEmployeeDialog` was dead code — no import of it anywhere — and it
   * carried `employeeFormSchema`, which mirrors the server: the Indian mobile
   * rule (normalise, then ten digits starting 6–9), a deliberate gender choice
   * rather than a pre-selected default, a base-salary floor, required emergency
   * contact details, a real email check.
   *
   * The form actually in use checked THREE fields for emptiness — first name,
   * last name, email — and nothing else. Not the email's shape. So "abcdefg"
   * was an acceptable phone number here, and the server's
   * `INDIAN_MOBILE_PATTERN` rejected it as an unexplained 422 after the user
   * had filled in the whole record.
   *
   * Deleting the dead dialog without moving its schema first would have thrown
   * away the better half of the pair. That is the one thing worth saying about
   * this change: the dead file held the stricter rules.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const candidate = {
      firstName: formData.firstName ?? '',
      lastName: formData.lastName ?? '',
      email: formData.email ?? '',
      phone: formData.phone ?? '',
      departmentId: formData.departmentId ?? '',
      designation: formData.designation ?? '',
      employmentType: formData.employmentType,
      status: formData.status,
      joinDate: formData.joinDate ?? '',
      dateOfBirth: formData.dateOfBirth ?? '',
      gender: formData.gender ?? '',
      location: formData.location ?? '',
      // Left undefined when blank; the schema reports it as required.
      baseSalary: formData.baseSalary,
      emergencyName: formData.emergencyContact?.name ?? '',
      emergencyRelationship: formData.emergencyContact?.relationship ?? '',
      emergencyPhone: formData.emergencyContact?.phone ?? '',
      address: formData.address ?? '',
      notes: formData.notes ?? '',
    };

    // Status-dependent fields (exit/resignation dates, reason) are checked alongside the schema.
    const stateErrors = { ...employmentStateProblems(formData), ...(employee ? {} : newHireProblems(formData, statutory)) };
    const rejectForm = (issues: { path: PropertyKey[]; message: string }[]) => {
      const fieldErrors: Record<string, string> = { ...stateErrors };
      for (const issue of issues) {
        const key = String(issue.path[0] ?? '');
        /* First message per field. Later ones for the same field are refinements
         * of the same problem and stacking them helps nobody. */
        if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      setErrors(fieldErrors);
      // Show the first tab with a problem rather than leaving it behind another tab.
      const firstTab = FORM_TABS.find(({ id }) => Object.keys(fieldErrors).some((f) => tabOfField(f) === id));
      if (firstTab) setActiveTab(firstTab.id);
      addToast({
        title: 'This record cannot be saved yet',
        message: `${Object.keys(fieldErrors).length} field(s) need attention. They are marked below.`,
        type: 'error',
      });
    };

    /*
     * On an existing record, a detail that was never recorded may stay blank:
     * demanding it blocked every edit of an older record (a work-shift change
     * needed an address and an emergency contact typed in first). A recorded
     * value still cannot be cleared, and anything typed is still validated.
     */
    const ignored = new Set<string>(payrollEditable ? [] : ['baseSalary']);
    if (employee) {
      const stored: Record<string, unknown> = {
        phone: employee.phone, dateOfBirth: employee.dateOfBirth, gender: employee.gender, location: employee.location,
        address: employee.address, emergencyName: employee.emergencyContact?.name,
        emergencyRelationship: employee.emergencyContact?.relationship, emergencyPhone: employee.emergencyContact?.phone,
      };
      for (const [field, value] of Object.entries(stored)) {
        const typed = candidate[field as keyof typeof candidate];
        if (!value && (typed === '' || typed == null)) ignored.add(field);
      }
    }
    const parsed = employeeSchema.safeParse(candidate);
    if (!parsed.success) {
      const issues = parsed.error.issues.filter((i) => !ignored.has(String(i.path[0] ?? '')));
      if (issues.length) {
        rejectForm(issues);
        return;
      }
    }
    if (Object.keys(stateErrors).length) {
      rejectForm([]);
      return;
    }
    setErrors({});

    try {
      setIsSubmitting(true);
      const parsedSkills = skillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const dept = departments.find((d) => d.id === formData.departmentId);

      const payload: Partial<Employee> & { aadhaar?: string } = {
        ...formData,
        ...(employee
          ? {}
          : {
              pan: statutory.pan.trim().toUpperCase(),
              aadhaar: statutory.aadhaar.replace(/\s/g, ''),
              ...(statutory.uan.trim() ? { uan: statutory.uan.trim() } : {}),
              ifsc: String(formData.ifsc ?? '').trim().toUpperCase(),
            }),
        skills: parsedSkills,
        // A gender never recorded is left out, not sent as '' (which the API refuses).
        gender: formData.gender || undefined,
        // Was `: 'Engineering'` — a department the employee may not be in.
        departmentName: dept ? dept.name : '',
      };

      await onSave(payload);
      addToast({
        title: employee ? 'Employee Updated' : 'Employee Created',
        message: `${formData.firstName} ${formData.lastName}'s record saved successfully.`,
        type: 'success',
      });
      onClose();
    } catch (err) {
      // The API's per-field answers ("body.pan") are shown on the fields they belong to.
      const fieldErrors = typeof err === 'object' && err !== null && 'fieldErrors' in err ? err.fieldErrors : undefined;
      const serverFields = Object.entries((fieldErrors ?? {}) as Record<string, string>).reduce(
        (acc, [field, message]) => ({ ...acc, [field.replace(/^body\./, '')]: message }),
        {} as Record<string, string>
      );
      if (Object.keys(serverFields).length) {
        setErrors(serverFields);
        const firstTab = FORM_TABS.find(({ id }) => Object.keys(serverFields).some((f) => tabOfField(f) === id));
        if (firstTab) setActiveTab(firstTab.id);
      }
      addToast({
        title: 'Error Saving Employee',
        message: errorMessage(err, 'Failed to save employee profile.'),
        type: 'error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={employee ? `Edit Profile: ${employee.fullName}` : 'Onboard New Employee'}
      description={employee ? "Fields marked * are required; a detail never recorded on this record can stay blank." : "Fields marked * are required."}
      width="xl"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} size="sm" disabled={isSubmitting} className="gap-1.5 bg-primary">
            <Save className="h-4 w-4" />
            {isSubmitting ? 'Saving Changes...' : employee ? 'Update Record' : 'Create Employee'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Navigation Tabs: a tab holding an error is marked, so errors are never hidden. */}
        <div className="flex flex-wrap items-center gap-2 border-b pb-2">
          {FORM_TABS.map(({ id, label, Icon }) => {
            const tabErrors = Object.keys(errors).filter((field) => tabOfField(field) === id).length;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-label={tabErrors ? `${label} (${tabErrors} error${tabErrors > 1 ? 's' : ''})` : label}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg ${
                  activeTab === id
                    ? 'bg-primary text-primary-foreground'
                    : tabErrors
                      ? 'text-destructive hover:bg-destructive/10'
                      : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
                {tabErrors > 0 && (
                  <span aria-hidden="true" className="ml-0.5 rounded-full bg-destructive px-1.5 text-[10px] text-white">
                    {tabErrors}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 1. PERSONAL FIELDS */}
        {activeTab === 'personal' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-first-name" className="text-xs font-bold text-foreground block mb-1">First Name *</label>
                <Input
                  id="emp-first-name"
                  value={formData.firstName || ''}
                  onChange={(e) => handleChange('firstName', e.target.value)}
                  error={errors.firstName}
                  placeholder="e.g. Jane"
                  required
                />
              </div>
              <div>
                <label htmlFor="emp-last-name" className="text-xs font-bold text-foreground block mb-1">Last Name *</label>
                <Input
                  id="emp-last-name"
                  value={formData.lastName || ''}
                  onChange={(e) => handleChange('lastName', e.target.value)}
                  error={errors.lastName}
                  placeholder="e.g. Doe"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-email-address" className="text-xs font-bold text-foreground block mb-1">Email Address *</label>
                <Input
                  id="emp-email-address"
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => handleChange('email', e.target.value)}
                  error={errors.email}
                  placeholder="jane.doe@company.com"
                  required
                />
              </div>
              <div>
                <label htmlFor="emp-phone-number" className="text-xs font-bold text-foreground block mb-1">Phone Number *</label>
                <Input
                  id="emp-phone-number"
                  value={formData.phone || ''}
                  onChange={(e) => handleChange('phone', e.target.value)}
                  error={errors.phone}
                  placeholder="98765 43210"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="emp-date-of-birth" className="text-xs font-bold text-foreground block mb-1">Date of Birth *</label>
                <Input
                  id="emp-date-of-birth"
                  type="date"
                  value={formData.dateOfBirth || ''}
                  onChange={(e) => handleChange('dateOfBirth', e.target.value)}
                  error={errors.dateOfBirth}
                />
              </div>
              <div>
                <label htmlFor="emp-gender" className="text-xs font-bold text-foreground block mb-1">Gender *</label>
                <Select
                  id="emp-gender"
                  value={formData.gender ?? ''}
                  onChange={(e) => handleChange('gender', e.target.value as Employee['gender'])}
                  error={errors.gender}
                  placeholder="Select…"
                  options={[
                    { value: 'Male', label: 'Male' },
                    { value: 'Female', label: 'Female' },
                    { value: 'Other', label: 'Other' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="emp-marital-status" className="text-xs font-bold text-foreground block mb-1">Marital Status</label>
                <Select
                  id="emp-marital-status"
                  value={formData.maritalStatus ?? ''}
                  onChange={(e) => handleChange('maritalStatus', e.target.value)}
                  placeholder="Select…"
                  options={[
                    { value: 'Single', label: 'Single' },
                    { value: 'Married', label: 'Married' },
                    { value: 'Divorced', label: 'Divorced' },
                  ]}
                />
              </div>
            </div>

            <div>
              <label htmlFor="emp-residential-address" className="text-xs font-bold text-foreground block mb-1">Residential Address *</label>
              <Input
                  id="emp-residential-address"
                value={formData.address || ''}
                onChange={(e) => handleChange('address', e.target.value)}
                  error={errors.address}
                placeholder="Street, area, city, state, PIN code"
              />
            </div>
          </div>
        )}

        {/* 2. PROFESSIONAL FIELDS */}
        {activeTab === 'professional' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-department" className="text-xs font-bold text-foreground block mb-1">Department *</label>
                <Select
                  id="emp-department"
                  value={formData.departmentId ?? ''}
                  onChange={(e) => handleChange('departmentId', e.target.value)}
                  error={errors.departmentId}
                  placeholder="Select…"
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              </div>
              <div>
                <label htmlFor="emp-designation-role-title" className="text-xs font-bold text-foreground block mb-1">Designation / Role Title *</label>
                <Input
                  id="emp-designation-role-title"
                  value={formData.designation || ''}
                  onChange={(e) => {
                    handleChange('designation', e.target.value);
                    handleChange('role', e.target.value);
                  }}
                  placeholder="e.g. Senior Software Engineer"
                  error={errors.designation}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="emp-employment-type" className="text-xs font-bold text-foreground block mb-1">Employment Type *</label>
                <Select
                  id="emp-employment-type"
                  value={formData.employmentType ?? ''}
                  onChange={(e) => handleChange('employmentType', e.target.value as Employee['employmentType'])}
                  error={errors.employmentType}
                  placeholder="Select…"
                  options={[
                    { value: 'Full-Time', label: 'Full-Time' },
                    { value: 'Part-Time', label: 'Part-Time' },
                    { value: 'Contract', label: 'Contract' },
                    { value: 'Intern', label: 'Intern' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="emp-employment-status" className="text-xs font-bold text-foreground block mb-1">Employment Status *</label>
                <Select
                  id="emp-employment-status"
                  value={formData.status ?? ''}
                  onChange={(e) => handleStatusChange(e.target.value as EmploymentStatus)}
                  error={errors.status}
                  placeholder="Select…"
                  disabled={employee?.status === 'Separated'}
                  options={statusOptions.map((s) => ({ value: s, label: s }))}
                />
              </div>
              <div>
                <label htmlFor="emp-join-date" className="text-xs font-bold text-foreground block mb-1">Join Date *</label>
                <Input
                  id="emp-join-date"
                  type="date"
                  value={formData.joinDate || ''}
                  onChange={(e) => handleChange('joinDate', e.target.value)}
                  error={errors.joinDate}
                />
              </div>
            </div>

            {(formData.status === 'Notice Period' || formData.status === 'Separated') && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
                {formData.status === 'Separated' && (
                  <div>
                    <label htmlFor="emp-separation-reason" className="text-xs font-bold text-foreground block mb-1">Separation Reason *</label>
                    <Select
                  id="emp-separation-reason"
                      value={formData.separationReason ?? ''}
                      onChange={(e) => handleChange('separationReason', (e.target.value || null) as Employee['separationReason'])}
                      error={errors.separationReason}
                      placeholder="Select…"
                      options={SEPARATION_REASONS.map((r) => ({ value: r, label: r }))}
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="emp-resignation-date" className="text-xs font-bold text-foreground block mb-1">
                    Resignation Date{formData.status === 'Notice Period' || formData.separationReason === 'Resigned' ? ' *' : ''}
                  </label>
                  <Input
                  id="emp-resignation-date"
                    type="date"
                    value={formData.resignationDate ?? ''}
                    onChange={(e) => handleChange('resignationDate', e.target.value || null)}
                    error={errors.resignationDate}
                  />
                </div>
                <div>
                  <label htmlFor="emp-exit-date" className="text-xs font-bold text-foreground block mb-1">
                    {formData.status === 'Notice Period' ? 'Expected Last Working Day *' : 'Last Working Day *'}
                  </label>
                  <Input
                  id="emp-exit-date"
                    type="date"
                    value={formData.exitDate ?? ''}
                    onChange={(e) => handleChange('exitDate', e.target.value || null)}
                    error={errors.exitDate}
                  />
                </div>
                {formData.status === 'Separated' && (
                  <p className="sm:col-span-3 text-[11px] text-muted-foreground">
                    Saving deactivates the employee&apos;s login. Regular payroll stops at the last working day; the exit month is settled through Full &amp; Final.
                  </p>
                )}
              </div>
            )}

            {employee && <EmployeeProjects employee={employee} />}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <span className="text-xs font-bold text-foreground block mb-1">Project Allocation</span>
                <p id="emp-project-allocation" className="h-9 flex items-center px-3 rounded-md border border-input bg-muted/40 text-sm" aria-readonly="true">
                  {!employee ? 'Bench until assigned to a project' : employee.status === 'Separated' ? 'Not applicable' : employee.allocationStatus ?? 'Not set'}
                </p>
                <p className="text-[10px] text-muted-foreground mt-1">Derived from project assignments; it cannot be edited here.</p>
              </div>
              <div>
                <label htmlFor="emp-notice-period-days" className="text-xs font-bold text-foreground block mb-1">Notice Period (days)</label>
                <Input
                  id="emp-notice-period-days"
                  type="number"
                  min={0}
                  max={365}
                  value={formData.noticePeriodDays ?? ''}
                  onChange={(e) => handleChange('noticePeriodDays', e.target.value === '' ? null : Number(e.target.value))}
                  error={errors.noticePeriodDays}
                  placeholder="Organisation default"
                />
              </div>
              <div>
                <span className="text-xs font-bold text-foreground block mb-1">Probation</span>
                <label className="flex items-center gap-2 h-9 text-xs">
                  <input
                    type="checkbox"
                    checked={formData.isProbation === true}
                    disabled={formData.status === 'Separated'}
                    onChange={(e) => handleChange('isProbation', e.target.checked)}
                  />
                  On probation
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-probation-end-date" className="text-xs font-bold text-foreground block mb-1">Probation End Date</label>
                <Input
                  id="emp-probation-end-date"
                  type="date"
                  value={formData.probationEndDate ?? ''}
                  onChange={(e) => handleChange('probationEndDate', e.target.value || null)}
                  error={errors.probationEndDate}
                />
              </div>
              <div>
                <label htmlFor="emp-confirmation-date" className="text-xs font-bold text-foreground block mb-1">Confirmation Date</label>
                <Input
                  id="emp-confirmation-date"
                  type="date"
                  value={formData.confirmationDate ?? ''}
                  onChange={(e) => handleChange('confirmationDate', e.target.value || null)}
                  error={errors.confirmationDate}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-work-location" className="text-xs font-bold text-foreground block mb-1">Work Location *</label>
                <Input
                  id="emp-work-location"
                  value={formData.location || ''}
                  onChange={(e) => handleChange('location', e.target.value)}
                  error={errors.location}
                  placeholder="Gwalior, Madhya Pradesh"
                />
              </div>
              <div>
                <label htmlFor="emp-work-shift" className="text-xs font-bold text-foreground block mb-1">Work Shift</label>
                <Input
                  id="emp-work-shift"
                  value={formData.workShift || ''}
                  onChange={(e) => handleChange('workShift', e.target.value)}
                  placeholder="09:30 AM - 06:30 PM IST"
                />
              </div>
            </div>

            <div>
              <label htmlFor="emp-skills-comma-separated" className="text-xs font-bold text-foreground block mb-1">Skills (comma-separated)</label>
              <Input
                  id="emp-skills-comma-separated"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder="TypeScript, React, Node.js, System Architecture"
              />
            </div>
          </div>
        )}

        {/* 3. EMERGENCY CONTACT */}
        {activeTab === 'emergency' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-contact-name" className="text-xs font-bold text-foreground block mb-1">Contact Name *</label>
                <Input
                  id="emp-contact-name"
                  value={formData.emergencyContact?.name || ''}
                  onChange={(e) => handleEmergencyChange('name', e.target.value)}
                  error={errors.emergencyName}
                  placeholder="Full name of emergency contact"
                />
              </div>
              <div>
                <label htmlFor="emp-relationship" className="text-xs font-bold text-foreground block mb-1">Relationship *</label>
                <Select
                  id="emp-relationship"
                  value={formData.emergencyContact?.relationship ?? ''}
                  onChange={(e) => handleEmergencyChange('relationship', e.target.value)}
                  error={errors.emergencyRelationship}
                  placeholder="Select…"
                  options={[
                    { value: 'Spouse', label: 'Spouse' },
                    { value: 'Parent', label: 'Parent' },
                    { value: 'Sibling', label: 'Sibling' },
                    { value: 'Relative', label: 'Relative' },
                    { value: 'Friend', label: 'Friend' },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-primary-phone" className="text-xs font-bold text-foreground block mb-1">Primary Phone *</label>
                <Input
                  id="emp-primary-phone"
                  value={formData.emergencyContact?.phone || ''}
                  onChange={(e) => handleEmergencyChange('phone', e.target.value)}
                  error={errors.emergencyPhone}
                  placeholder="98765 43210"
                />
              </div>
              <div>
                <label htmlFor="emp-alternate-phone" className="text-xs font-bold text-foreground block mb-1">Alternate Phone</label>
                <Input
                  id="emp-alternate-phone"
                  value={formData.emergencyContact?.alternatePhone || ''}
                  onChange={(e) => handleEmergencyChange('alternatePhone', e.target.value)}
                  placeholder="98765 43210"
                />
              </div>
            </div>

            <div>
              <label htmlFor="emp-contact-address" className="text-xs font-bold text-foreground block mb-1">Contact Address</label>
              <Input
                  id="emp-contact-address"
                value={formData.emergencyContact?.address || ''}
                onChange={(e) => handleEmergencyChange('address', e.target.value)}
                placeholder="Street Address"
              />
            </div>
          </div>
        )}

        {/* 4. PAYROLL FIELDS */}
        {activeTab === 'payroll' && !payrollEditable && (
          <p className="rounded-xl border bg-muted/40 p-4 text-xs text-muted-foreground">
            Salary, bank and statutory details are visible only with the &ldquo;View Compensation Data&rdquo; permission.
            The rest of this record can still be edited and saved.
          </p>
        )}
        {activeTab === 'payroll' && payrollEditable && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-base-salary-year" className="text-xs font-bold text-foreground block mb-1">Base Salary (₹ / Year) *</label>
                <Input
                  id="emp-base-salary-year"
                  type="number"
                  value={formData.baseSalary ?? ''}
                  onChange={(e) =>
                    handleChange('baseSalary', e.target.value === '' ? undefined : parseFloat(e.target.value))
                  }
                  placeholder="Annual CTC"
                  error={errors.baseSalary}
                />
              </div>
              <div>
                <label htmlFor="emp-pay-frequency" className="text-xs font-bold text-foreground block mb-1">Pay Frequency</label>
                <Select
                  id="emp-pay-frequency"
                  value={formData.payFrequency ?? ''}
                  placeholder="Select…"
                  onChange={(e) => handleChange('payFrequency', e.target.value as Employee['payFrequency'])}
                  // Payroll runs monthly only; a stored legacy value is still shown as recorded.
                  options={[
                    { value: 'Monthly', label: 'Monthly' },
                    ...(formData.payFrequency && formData.payFrequency !== 'Monthly'
                      ? [{ value: formData.payFrequency, label: `${formData.payFrequency} (as recorded)` }]
                      : []),
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="emp-bank-name" className="text-xs font-bold text-foreground block mb-1">Bank Name</label>
                <Input
                  id="emp-bank-name"
                  value={formData.bankName || ''}
                  onChange={(e) => handleChange('bankName', e.target.value)}
                  placeholder="Bank name"
                />
              </div>
              <div>
                <label htmlFor="emp-account-number" className="text-xs font-bold text-foreground block mb-1">Account Number</label>
                <Input
                  id="emp-account-number"
                  value={formData.accountNumber || ''}
                  onChange={(e) => handleChange('accountNumber', e.target.value)}
                  placeholder="Account number"
                />
              </div>
              <div>
                <label htmlFor="emp-ifsc-code" className="text-xs font-bold text-foreground block mb-1">IFSC Code{employee ? '' : ' *'}</label>
                <Input
                  id="emp-ifsc-code"
                  value={formData.ifsc || ''}
                  onChange={(e) => handleChange('ifsc', e.target.value)}
                  placeholder="e.g. SBIN0001234"
                  error={errors.ifsc}
                />
              </div>
            </div>
            {!employee && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t">
                <div>
                  <label htmlFor="emp-pan" className="text-xs font-bold text-foreground block mb-1">PAN *</label>
                  <Input
                    id="emp-pan"
                    value={statutory.pan}
                    onChange={(e) => setStatutory((prev) => ({ ...prev, pan: e.target.value }))}
                    placeholder="ABCDE1234F"
                    error={errors.pan}
                  />
                </div>
                <div>
                  <label htmlFor="emp-aadhaar" className="text-xs font-bold text-foreground block mb-1">Aadhaar *</label>
                  <Input
                    id="emp-aadhaar"
                    inputMode="numeric"
                    autoComplete="off"
                    value={statutory.aadhaar}
                    onChange={(e) => setStatutory((prev) => ({ ...prev, aadhaar: e.target.value }))}
                    helperText="Only the last 4 digits are stored."
                    error={errors.aadhaar}
                  />
                </div>
                <div>
                  <label htmlFor="emp-uan" className="text-xs font-bold text-foreground block mb-1">UAN</label>
                  <Input
                    id="emp-uan"
                    inputMode="numeric"
                    value={statutory.uan}
                    onChange={(e) => setStatutory((prev) => ({ ...prev, uan: e.target.value }))}
                    helperText="When EPFO has issued one."
                    error={errors.uan}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </form>
    </Drawer>
  );
};
