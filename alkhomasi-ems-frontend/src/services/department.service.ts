import { departmentRepository, DepartmentRepository } from '../repositories/department.repository';
import { Department, DepartmentAnalytics } from '../domain/department.domain';
import { Employee } from '../domain/employee.domain';
import { assertServicePermission, PERMISSIONS } from '../config/permissions';

export class DepartmentService {
  constructor(private deptRepo: DepartmentRepository = departmentRepository) {}

  async getDepartments(): Promise<Department[]> {
    assertServicePermission(PERMISSIONS.DEPARTMENTS_VIEW, 'view departments');
    return this.deptRepo.findAll();
  }

  async getDepartmentById(id: string): Promise<Department | null> {
    assertServicePermission(PERMISSIONS.DEPARTMENTS_VIEW, 'view department details');
    return this.deptRepo.findById(id);
  }

  /**
   * Creates a department.
   *
   * The payload is passed through as entered. This previously invented a
   * complete department around whatever the user typed — a 500,000 budget, a
   * 70/20/10 spend breakdown, `headId: 'emp-001'`, an "unassigned@company.com"
   * head, a 75% KPI figure, three OKRs and two active projects — none of which
   * anyone had decided. The server applies its own validation and leaves
   * unsupplied fields genuinely unset.
   */
  async createDepartment(data: Partial<Department>): Promise<Department> {
    assertServicePermission(PERMISSIONS.DEPARTMENTS_MANAGE, 'create department');
    return this.deptRepo.create(data);
  }

  async updateDepartment(id: string, updates: Partial<Department>): Promise<Department> {
    assertServicePermission(PERMISSIONS.DEPARTMENTS_MANAGE, 'update department');
    return this.deptRepo.update(id, updates);
  }

  /**
   * Deletes a department, transferring its members in one server-side operation.
   *
   * The browser previously fetched every employee and reassigned them one PATCH
   * at a time. A failure midway left some employees moved and others orphaned,
   * with no way to tell which. The server performs the transfer in a single
   * transaction and refuses to delete a populated department without a target.
   */
  async deleteDepartment(id: string, transferDepartmentId?: string): Promise<{ success: boolean; reassignedCount: number }> {
    assertServicePermission(PERMISSIONS.DEPARTMENTS_MANAGE, 'delete department');
    await this.deptRepo.delete(id, transferDepartmentId);
    return { success: true, reassignedCount: 0 };
  }

  /**
   * A department's members, from the department's own endpoint.
   *
   * Previously fetched up to 200 employees company-wide and filtered them in
   * the browser, which silently truncated any department whose members fell
   * beyond that page.
   */
  async getDepartmentEmployees(departmentId: string): Promise<Employee[]> {
    return this.deptRepo.getEmployees(departmentId);
  }

  /**
   * Department analytics, aggregated by the server.
   *
   * This previously derived every figure in the browser from the employee list,
   * and filled gaps with invented numbers: `baseSalary || 80000`,
   * `annualBudget || 500000`, `spentBudget || 320000`. A department with no
   * configured budget therefore displayed a plausible one, and headcount cost
   * was computed from a fabricated salary for anyone whose real figure the
   * caller was not permitted to see.
   *
   * The server sends null for an unset budget and omits budget fields for
   * callers not entitled to them; an invented 500,000 is never substituted.
   */
  async getDepartmentAnalytics(departmentId: string): Promise<DepartmentAnalytics | null> {
    return this.deptRepo.getAnalytics(departmentId);
  }
}

export const departmentService = new DepartmentService();
