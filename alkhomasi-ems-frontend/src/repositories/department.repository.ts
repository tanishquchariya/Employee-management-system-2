import { Department, DepartmentAnalytics } from '../domain/department.domain';
import { Employee } from '../domain/employee.domain';
import { apiClient } from '../services/api/client';
import { fetchAllPages } from './paging';

export class DepartmentRepository {
  async findAll(): Promise<Department[]> {
    return fetchAllPages<Department>('/departments');
  }

  async findById(id: string): Promise<Department | null> {
    try {
      const res = await apiClient.get<Department>(`/departments/${id}`);
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  async create(dept: Partial<Department>): Promise<Department> {
    const res = await apiClient.post<Department>('/departments', dept);
    return res.data;
  }

  async update(id: string, data: Partial<Department>): Promise<Department> {
    const res = await apiClient.patch<Department>(`/departments/${id}`, data);
    return res.data;
  }

  /** Headcounts are maintained server-side; this refreshes the local copy. */
  async recalculateHeadcounts(): Promise<void> {
    await this.findAll();
  }

  /**
   * Deleting a populated department requires an explicit transfer target. The
   * server refuses the request otherwise rather than leaving employees pointing
   * at a department that no longer exists.
   */
  async delete(id: string, transferToDepartmentId?: string): Promise<boolean> {
    await apiClient.delete(`/departments/${id}`, {
      params: transferToDepartmentId ? { transferToDepartmentId } : undefined,
    });
    return true;
  }

  async getEmployees(id: string): Promise<Employee[]> {
    const res = await apiClient.get<Employee[]>(`/departments/${id}/employees`);
    return (res.data as Employee[]) || [];
  }

  async getAnalytics(id: string): Promise<DepartmentAnalytics | null> {
    const res = await apiClient.get<DepartmentAnalytics>(`/departments/${id}/analytics`);
    return (res.data as DepartmentAnalytics) ?? null;
  }
}

export const departmentRepository = new DepartmentRepository();
