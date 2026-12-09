import { employeeRepository, EmployeeRepository, SeparationDetails } from '../repositories/employee.repository';
import { todayKey } from '../config/locale';
import { departmentRepository, DepartmentRepository } from '../repositories/department.repository';
import { Employee, EmployeeFilterParams, PaginatedResponse, EmploymentStatus } from '../domain/employee.domain';
import type { DesignationRecord, DesignationInput } from '../domain/employee.domain';
import { validateEmailFormat, validateStatusTransition, validateDepartmentExists } from '../utils/employeeValidation';
import { employmentStateProblems } from '../utils/employmentState';
import { assertServicePermission, PERMISSIONS } from '../config/permissions';
import { assertRequired, ValidationError } from './validation/assertRequired';
import { toEmployeeDocuments } from './employeeDocuments';

export class EmployeeService {
  constructor(
    private empRepo: EmployeeRepository = employeeRepository,
    private deptRepo: DepartmentRepository = departmentRepository
  ) {}

  async getEmployees(params: Partial<EmployeeFilterParams> = {}): Promise<PaginatedResponse<Employee>> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'view employees');
    return this.empRepo.findAll(params);
  }

  async getEmployeeById(id: string): Promise<Employee | null> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'view employee profile');
    return this.empRepo.findById(id);
  }

  async getEmployeeByEmail(email: string): Promise<Employee | null> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'view employee profile');
    return this.empRepo.findByEmail(email);
  }

  async createEmployee(data: Partial<Employee>): Promise<Employee> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_CREATE, 'create employee');
    const depts = await this.deptRepo.findAll();

    // 1. Email format. Uniqueness is the server's call (409): a client-side
    // check could only ever see one page of employees.
    if (data.email) {
      const emailValidation = validateEmailFormat(data.email);
      if (!emailValidation.isValid) {
        throw new ValidationError(emailValidation.error || 'Invalid employee email.', 'email');
      }
    }

    /*
     * No fabricated email. This minted `emp.<timestamp>@company.com` for a
     * caller who supplied none — a unique-looking address that reaches nobody,
     * on the record used to contact that person and to key their account.
     */
    const email = String(data.email ?? '').trim().toLowerCase();

    // 2. Department Resolution
    let deptId = data.departmentId;
    let deptName = data.departmentName;

    if (deptId || deptName) {
      const deptCheck = validateDepartmentExists(deptId || deptName || '', depts);
      if (deptCheck.department) {
        deptId = deptCheck.department.id;
        deptName = deptCheck.department.name;
      }
    }
    // No fallback to the first department. Assigning someone to whichever
    // department happens to sort first is a guess about where they work, and it
    // silently distorts headcount, budget and every department-scoped view.

    /*
     * Required fields are refused rather than invented.
     *
     * These previously became: firstName 'New', lastName 'Employee', phone
     * '+1 (555) 000-0000', departmentId 'dept-001' (an id matching no
     * department, so it failed validation with a confusing 422), baseSalary
     * 85000, and managerName 'Sophia Chen' — attributing a real named person as
     * someone's manager. The Add Employee form already requires all of them, so
     * none of these fallbacks was reachable from the UI; they fired only for
     * programmatic callers, which is where an invented salary is least likely
     * to be noticed.
     */
    assertRequired(
      { ...data, email, departmentId: deptId },
      ['firstName', 'lastName', 'email', 'departmentId', 'designation', 'joinDate', 'baseSalary'],
      'employee'
    );

    const newEmployee = {
      ...data,
      email,
      departmentId: deptId,
      departmentName: deptName ?? '',
      firstName: data.firstName,
      lastName: data.lastName,
      fullName: `${data.firstName} ${data.lastName}`.trim(),
      designation: data.designation,
      role: data.role ?? data.designation,
      joinDate: data.joinDate,
      baseSalary: data.baseSalary,

      // Rules, applied uniformly and true of every new employee.
      employmentType: data.employmentType || 'Full-Time',
      status: data.status || 'Active',

      // Descriptive. Absent means unknown, and blank says so honestly; the
      // previous placeholders described a person who does not exist.
      phone: data.phone ?? '',
      hasPhoto: Boolean(data.hasPhoto),
      gender: data.gender ?? '',
      location: data.location ?? '',
      address: data.address ?? '',
      dateOfBirth: data.dateOfBirth ?? '',
      // Omitted when unset: the API rejects an empty string as an id.
      managerId: data.managerId || undefined,
      managerName: data.managerName ?? '',
      skills: data.skills ?? [],
      documents: toEmployeeDocuments(data.documents),
      emergencyContact: data.emergencyContact ?? undefined,
    } as Partial<Employee>;

    // employeeCode is issued by the server's atomic counter. Generating one
    // here from Math.random() raced the counter and could collide.
    delete (newEmployee as { employeeCode?: string }).employeeCode;
    delete (newEmployee as { id?: string }).id;

    const created = await this.empRepo.create(newEmployee as Employee);
    await this.deptRepo.recalculateHeadcounts();
    return created;
  }

  async updateEmployee(id: string, updates: Partial<Employee>): Promise<Employee> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_EDIT, 'edit employee profile');
    const existing = await this.empRepo.findById(id);
    if (!existing) throw new Error(`Employee with ID ${id} not found`);

    // 1. Email validation if changed
    if (updates.email && updates.email.trim().toLowerCase() !== existing.email.toLowerCase()) {
      const emailVal = validateEmailFormat(updates.email);
      if (!emailVal.isValid) throw new ValidationError(emailVal.error ?? 'Invalid email address.', 'email');
    }

    // 2. Status transition validation if changed
    if (updates.status && updates.status !== existing.status) {
      const trans = validateStatusTransition(existing.status, updates.status);
      if (!trans.isValid) throw new ValidationError(trans.error ?? 'Invalid status transition.', 'status');
    }

    // 3. Department reassignment & timeline event
    let newDeptName = updates.departmentName || existing.departmentName;
    const timelineUpdates = [...(existing.timeline || [])];

    if (updates.departmentId && updates.departmentId !== existing.departmentId) {
      const depts = await this.deptRepo.findAll();
      const deptCheck = validateDepartmentExists(updates.departmentId, depts);
      if (deptCheck.department) {
        newDeptName = deptCheck.department.name;
      }

      timelineUpdates.unshift({
        id: `tl-${Date.now()}`,
        title: 'Department Transferred',
        date: todayKey(),
        category: 'general',
        description: `Transferred from ${existing.departmentName} to ${newDeptName}.`,
        author: 'System Admin',
      });
    }

    const firstName = updates.firstName ?? existing.firstName;
    const lastName = updates.lastName ?? existing.lastName;

    const payload: Partial<Employee> = {
      ...updates,
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`.trim(),
      email: updates.email ? updates.email.trim().toLowerCase() : existing.email,
      departmentName: newDeptName,
      timeline: timelineUpdates,
    };

    const updated = await this.empRepo.update(id, payload);
    await this.deptRepo.recalculateHeadcounts();
    return updated;
  }

  /** Separates the employee (soft delete). Reason and last working day are required, never assumed. */
  async deleteEmployee(id: string, separation: SeparationDetails): Promise<boolean> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_DELETE, 'separate employee record');
    const problems = employmentStateProblems({ status: 'Separated', ...separation });
    const first = Object.entries(problems)[0];
    if (first) throw new ValidationError(first[1], first[0]);
    const deleted = await this.empRepo.delete(id, separation);
    if (deleted) {
      await this.deptRepo.recalculateHeadcounts();
    }
    return deleted;
  }

  async bulkImportEmployees(newEmployees: Partial<Employee>[]): Promise<Employee[]> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_CREATE, 'bulk import employees');
    const depts = await this.deptRepo.findAll();

    const added: Employee[] = [];
    const validationErrors: string[] = [];
    const seenEmails = new Set<string>();

    newEmployees.forEach((empData, i) => {
      const rowIndex = i + 1;
      const email = empData.email ? empData.email.trim() : '';

      if (!email) {
        validationErrors.push(`Row ${rowIndex}: Email address is required.`);
        return;
      }

      // Uniqueness against existing employees is checked by the server, which
      // sees every record; a page of them here would miss duplicates.
      const emailCheck = validateEmailFormat(email);
      if (!emailCheck.isValid) {
        validationErrors.push(`Row ${rowIndex}: ${emailCheck.error}`);
        return;
      }

      if (seenEmails.has(email.toLowerCase())) {
        validationErrors.push(`Row ${rowIndex}: Duplicate email '${email}' in import batch.`);
        return;
      }
      seenEmails.add(email.toLowerCase());

      let deptId = empData.departmentId;
      let deptName = empData.departmentName;

      if (deptName || deptId) {
        const deptCheck = validateDepartmentExists(deptName || deptId || '', depts);
        if (deptCheck.department) {
          deptId = deptCheck.department.id;
          deptName = deptCheck.department.name;
        } else {
          validationErrors.push(`Row ${rowIndex}: Department '${deptName || deptId}' not found.`);
          return;
        }
      }
      // No fallback to the first department: an import row with no department
      // is incomplete, not a row belonging to whichever department sorts first.

      /*
       * Incomplete rows are reported, not completed.
       *
       * Every field below had a fallback: 'Imported'/'Staff' for names,
       * baseSalary 75000, 'Company HQ' for address, ['General'] for skills, a
       * placeholder emergency contact. The backend's bulk-import validation
       * requires designation, employmentType and joinDate and rejects rows
       * missing them — but that guard was UNREACHABLE, because this layer
       * filled every gap before the request was sent. The server never saw an
       * incomplete row.
       */
      const missing = ['firstName', 'lastName', 'designation', 'joinDate', 'baseSalary']
        .filter((field) => {
          const value = (empData as Record<string, unknown>)[field];
          return value === undefined || value === null || String(value).trim() === '';
        });
      if (!deptId) missing.push('department');
      if (missing.length) {
        validationErrors.push(`Row ${rowIndex}: missing required field(s): ${missing.join(', ')}.`);
        return;
      }

      const created = {
        firstName: empData.firstName,
        lastName: empData.lastName,
        fullName: `${empData.firstName} ${empData.lastName}`,
        email: email.toLowerCase(),
        departmentId: deptId,
        departmentName: deptName ?? '',
        designation: empData.designation,
        role: empData.role ?? empData.designation,
        joinDate: empData.joinDate,
        baseSalary: empData.baseSalary,

        // Rules, uniform across every imported row.
        employmentType: empData.employmentType || 'Full-Time',
        status: empData.status || 'Active',

        // Descriptive: blank is honestly unknown.
        phone: empData.phone ?? '',
        hasPhoto: Boolean(empData.hasPhoto),
        gender: empData.gender ?? '',
        location: empData.location ?? '',
        address: empData.address ?? '',
        dateOfBirth: empData.dateOfBirth ?? '',
        skills: empData.skills ?? [],
        documents: [],
        timeline: [
          {
            id: `tl-${Date.now()}-${i}`,
            title: 'Imported via CSV',
            date: todayKey(),
            category: 'onboarding',
            description: 'Employee profile created via bulk CSV import.',
            author: 'System Admin',
          },
        ],
        ...empData,
      } as Partial<Employee>;

      // id and employeeCode are issued by the server: the code comes from the
      // atomic counter, so generating one here would race it.
      delete (created as { id?: string }).id;
      delete (created as { employeeCode?: string }).employeeCode;

      added.push(created as Employee);
    });

    if (validationErrors.length > 0) {
      throw new ValidationError(`CSV import rejected:\n${validationErrors.join('\n')}`);
    }

    await this.empRepo.bulkCreate(added);
    await this.deptRepo.recalculateHeadcounts();
    return added;
  }

  async bulkUpdateStatus(ids: string[], status: EmploymentStatus, details: SeparationDetails = {}): Promise<number> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_EDIT, 'bulk update employee status');
    // Per-employee transitions are checked by the caller's dialog and, all-or-nothing, by the server.

    // Separated / Notice Period need their dates (and a reason) for everyone selected.
    if (status === 'Separated' || status === 'Notice Period') {
      const problems = employmentStateProblems({ status, ...details });
      const first = Object.entries(problems)[0];
      if (first) throw new ValidationError(first[1], first[0]);
    }

    const count = await this.empRepo.bulkUpdateStatus(ids, status, details);
    await this.deptRepo.recalculateHeadcounts();
    return count;
  }

  async bulkUpdateDepartment(ids: string[], departmentId: string): Promise<number> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_EDIT, 'bulk reassign department');
    const depts = await this.deptRepo.findAll();
    const targetDept = depts.find((d) => d.id === departmentId);
    if (!targetDept) {
      throw new Error(`Department with ID ${departmentId} not found`);
    }

    const count = await this.empRepo.bulkUpdateDepartment(ids, departmentId, targetDept.name);
    await this.deptRepo.recalculateHeadcounts();
    return count;
  }

  // Designations CRUD, served by /designations. Renaming a title propagates to
  // every employee holding it, so nobody is left pointing at a title that no
  // longer exists.
  async getDesignations(): Promise<DesignationRecord[]> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'view designations');
    const { apiClient } = await import('./api/client');
    const res = await apiClient.get<DesignationRecord[]>('/designations');
    return res.data || [];
  }

  async createDesignation(data: DesignationInput): Promise<DesignationRecord> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_CREATE, 'create designation');
    const { apiClient } = await import('./api/client');
    const res = await apiClient.post<DesignationRecord>('/designations', data);
    return res.data;
  }

  async updateDesignation(id: string, updates: Partial<DesignationInput>): Promise<DesignationRecord> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_EDIT, 'update designation');
    const { apiClient } = await import('./api/client');
    const res = await apiClient.patch<DesignationRecord>(`/designations/${id}`, updates);
    return res.data;
  }

  /** Uploads one employee photograph. See the repository note. */
  async uploadPhoto(id: string, file: File): Promise<void> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_VIEW, 'upload an employee photograph');
    return this.empRepo.uploadPhoto(id, file);
  }

  async deleteDesignation(id: string): Promise<boolean> {
    assertServicePermission(PERMISSIONS.EMPLOYEES_DELETE, 'delete designation');
    const { apiClient } = await import('./api/client');
    await apiClient.delete(`/designations/${id}`);
    return true;
  }
}

export const employeeService = new EmployeeService();

