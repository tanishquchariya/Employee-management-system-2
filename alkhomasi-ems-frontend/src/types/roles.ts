import { UserRole } from '../context/AuthContext';

export interface PermissionGroup {
  category: string;
  permissions: {
    key: string;
    label: string;
    description: string;
  }[];
}

export interface RoleDefinition {
  id: string;
  name: UserRole;
  description: string;
  userCount: number;
  isSystem: boolean;
  permissions: string[];
}
