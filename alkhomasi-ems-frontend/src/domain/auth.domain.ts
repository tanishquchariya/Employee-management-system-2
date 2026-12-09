import { UserRole } from '../config/permissions';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /* The employee record this account is linked to, when there is one. Needed
   * to resolve the photograph, which lives on the employee, not the account. */
  employeeId?: string | null;
  hasPhoto?: boolean;
  department: string;
  title: string;
  /*
   * WHAT THIS ACCOUNT MAY DO, AS THE SERVER RESOLVED IT.
   *
   * Supplied by `/auth/login`, `/auth/refresh` and `/auth/me`, from the same
   * `getPermissionsForRole` the middleware enforces with — so the UI hides what
   * the API would refuse, and shows what it would allow, for this user.
   *
   * Optional in the TYPE only because an older API build would omit it. It is
   * never treated as "no permissions": absent means UNKNOWN, and
   * `ProtectedRoute` blocks rather than guessing. See `effectivePermissions`.
   */
  permissions?: string[];
}

export interface LoginCredentials {
  email: string;
  password?: string;
  rememberMe?: boolean;
}

export interface AuthResponse {
  success: boolean;
  message: string;
  token?: string;
  user?: User;
}

export interface SessionInfo {
  token: string;
  user: User;
  expiresAt?: number;
}

/**
 * Interface contract for Authentication API implementation.
 * Allows swapping between MockAuthApi and real HttpAuthApi seamlessly.
 */
export interface IAuthApi {
  postLogin(credentials: LoginCredentials): Promise<AuthResponse>;
  postLogout(): Promise<AuthResponse>;
  getMe(token?: string): Promise<AuthResponse>;
  postForgotPassword(email: string): Promise<AuthResponse>;
  postResetPassword(token: string, newPassword: string): Promise<AuthResponse>;
  postChangePassword(currentPassword: string, newPassword: string): Promise<AuthResponse>;
}

