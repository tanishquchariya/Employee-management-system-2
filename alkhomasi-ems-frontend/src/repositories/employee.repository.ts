import { Employee, EmployeeFilterParams, PaginatedResponse, EmploymentStatus, SeparationReason } from '../domain/employee.domain';

/** What a move to Separated (or Notice Period) records. Required fields depend on the status. */
export interface SeparationDetails {
  separationReason?: SeparationReason;
  exitDate?: string;
  resignationDate?: string;
}
import { apiClient } from '../services/api/client';

/**
 * All filtering, sorting and pagination now happen in the database. The
 * previous implementation pulled every record into memory and sliced it there,
 * which is why the list and the dashboard counts could disagree.
 */
/** Allocation is derived from project assignments; the API refuses it, so it is never sent. */
function withoutDerived<T extends Partial<Employee>>(data: T): T {
  const copy = { ...data } as T & { allocationComputedOn?: unknown };
  delete copy.allocationStatus;
  delete copy.allocationComputedOn;
  return copy;
}

export class EmployeeRepository {
  async findAll(params: Partial<EmployeeFilterParams> = {}): Promise<PaginatedResponse<Employee>> {
    const normalise = (value?: string) =>
      !value || value === 'all' || value === 'All' ? undefined : value;

    const res = await apiClient.get<Employee[]>('/employees', {
      params: {
        page: params.page ?? 1,
        limit: params.limit ?? 10,
        search: params.search || undefined,
        departmentId: normalise(params.departmentId as string),
        role: normalise(params.role as string),
        status: normalise(params.status as string),
        employmentType: normalise(params.employmentType as string),
        allocationStatus: normalise(params.allocationStatus as string),
        isProbation: params.isProbation || undefined,
        sortBy: params.sortBy || 'fullName',
        sortOrder: params.sortOrder || 'asc',
      },
    });

    const meta = (res as unknown as { meta?: { page: number; limit: number; totalItems: number; totalPages: number } }).meta;

    return {
      data: (res.data as Employee[]) || [],
      total: meta?.totalItems ?? (res.data as Employee[])?.length ?? 0,
      page: meta?.page ?? params.page ?? 1,
      limit: meta?.limit ?? params.limit ?? 10,
      totalPages: meta?.totalPages ?? 1,
    };
  }

  /** Every employee the caller may see, page by page (the API caps a page at 200). */
  async getAllRaw(): Promise<Employee[]> {
    const all: Employee[] = [];
    for (let page = 1; ; page += 1) {
      const res = await apiClient.get<Employee[]>('/employees', { params: { limit: 200, page } });
      all.push(...((res.data as Employee[]) || []));
      const meta = (res as unknown as { meta?: { totalPages?: number } }).meta;
      if (page >= (meta?.totalPages ?? 1)) return all;
    }
  }

  async findById(id: string): Promise<Employee | null> {
    try {
      const res = await apiClient.get<Employee>(`/employees/${id}`);
      return res.data ?? null;
    } catch {
      return null;
    }
  }

  async findByEmail(email: string): Promise<Employee | null> {
    const res = await apiClient.get<Employee[]>('/employees', { params: { search: email, limit: 1 } });
    const list = (res.data as Employee[]) || [];
    return list.find((e) => e.email?.toLowerCase() === email.toLowerCase()) ?? null;
  }

  async findByCode(code: string): Promise<Employee | null> {
    const res = await apiClient.get<Employee[]>('/employees', { params: { search: code, limit: 1 } });
    const list = (res.data as Employee[]) || [];
    return list.find((e) => e.employeeCode?.toLowerCase() === code.toLowerCase()) ?? null;
  }

  async create(employee: Partial<Employee>): Promise<Employee> {
    const res = await apiClient.post<Employee>('/employees', withoutDerived(employee));
    return res.data;
  }

  async update(id: string, data: Partial<Employee>): Promise<Employee> {
    const res = await apiClient.patch<Employee>(`/employees/${id}`, withoutDerived(data));
    return res.data;
  }

  /**
   * Removal is a soft delete: the employee is marked Separated (with the
   * reason and last working day supplied) so their payroll and attendance
   * history survives. The server deactivates the login and re-parents
   * dependants.
   */
  async delete(id: string, separation: SeparationDetails): Promise<boolean> {
    await apiClient.delete(`/employees/${id}`, { params: { ...separation } });
    return true;
  }

  async bulkCreate(employees: Partial<Employee>[]): Promise<Employee[]> {
    const res = await apiClient.post<{ created: Employee[] }>('/employees/bulk-import', { employees });
    const payload = res.data as unknown as { created?: Employee[] };
    return payload?.created ?? [];
  }

  async bulkUpdateStatus(ids: string[], status: EmploymentStatus, details: SeparationDetails = {}): Promise<number> {
    const res = await apiClient.patch<{ modifiedCount: number }>('/employees/bulk/status', { ids, status, ...details });
    return res.data?.modifiedCount ?? 0;
  }

  async bulkUpdateDepartment(ids: string[], departmentId: string, _departmentName: string): Promise<number> {
    const res = await apiClient.patch<{ modifiedCount: number }>('/employees/bulk/department', { ids, departmentId });
    return res.data?.modifiedCount ?? 0;
  }

  async getDirectReports(id: string): Promise<Employee[]> {
    const res = await apiClient.get<Employee[]>(`/employees/${id}/direct-reports`);
    return (res.data as Employee[]) || [];
  }

  /**
   * Sends the image ITSELF. No multipart envelope, no filename.
   *
   * The server identifies the bytes by their magic numbers, refuses anything
   * that is not actually a PNG or a JPEG whatever the header claims, and
   * stores it under a random key that says nothing about whose photograph it
   * is. The filename is not sent because the server has no use for it and a
   * client-supplied one is attacker-controlled.
   */
  async uploadPhoto(id: string, file: File): Promise<void> {
    await apiClient.post(`/employees/${id}/avatar`, undefined, {
      rawBody: file,
      headers: { 'Content-Type': file.type },
    });
  }
}

export const employeeRepository = new EmployeeRepository();
