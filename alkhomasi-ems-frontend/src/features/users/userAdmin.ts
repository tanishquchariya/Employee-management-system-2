import { apiClient } from '../../services/api/client';
import type { UserRole } from '../../config/permissions';

/** A login account as GET /users returns it (never the password). */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  employeeId: string | null;
  department?: string;
  title?: string;
  isActive: boolean;
  mustChangePassword?: boolean;
  lastLoginAt?: string | null;
  lockedUntil?: string | null;
  hasPhoto?: boolean;
}

export interface NewUserInput {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  employeeId: string;
  title?: string;
  department?: string;
}

/** The server's password policy (auth.validation.js passwordSchema), checked before sending. */
export function passwordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 8) problems.push('at least 8 characters');
  if (password.length > 128) problems.push('128 characters or fewer');
  if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
  if (!/[0-9]/.test(password)) problems.push('a number');
  if (!/[^A-Za-z0-9]/.test(password)) problems.push('a special character');
  return problems;
}

export const userAdmin = {
  async list(): Promise<AdminUser[]> {
    const res = await apiClient.get<AdminUser[]>('/users', { params: { limit: 200 } });
    return (res.data as AdminUser[]) || [];
  },
  async create(input: NewUserInput): Promise<AdminUser> {
    // The person signs in with this once and must replace it.
    const res = await apiClient.post<AdminUser>('/users', { ...input, mustChangePassword: true });
    return res.data as AdminUser;
  },
  async update(id: string, changes: { role?: UserRole; isActive?: boolean }): Promise<AdminUser> {
    const res = await apiClient.patch<AdminUser>(`/users/${id}`, changes);
    return res.data as AdminUser;
  },
  async resetPassword(id: string, newPassword: string): Promise<void> {
    await apiClient.post(`/users/${id}/reset-password`, { newPassword, mustChangePassword: true });
  },
  async deactivate(id: string): Promise<void> {
    await apiClient.delete(`/users/${id}`);
  },
};
