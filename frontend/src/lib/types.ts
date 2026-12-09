export type UserStatus = 'pending' | 'active' | 'rejected' | 'inactive';

export interface RoleRef {
  id: number;
  name: string;
  label: string;
}

export interface Department {
  id: number;
  name: string;
}

export interface User {
  id: number;
  employee_code: string;
  name: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  status_reason: string | null;
  status_changed_at: string | null;
  registered_via: 'self' | 'admin';
  last_login_at: string | null;
  created_at: string | null;
  role?: RoleRef;
  department?: Department | null;
  status_changed_by?: { id: number; name: string } | null;
  permissions?: string[];
}

export interface AdminDepartment {
  id: number;
  name: string;
  code: string | null;
  is_active: boolean;
  users_count: number;
}

export interface AccessRole {
  id: number;
  name: string;
  label: string;
  is_system: boolean;
  /** the Admin role: always holds every permission and cannot be edited */
  locked: boolean;
  users_count: number;
  permissions: string[];
}

export interface PermissionDef {
  key: string;
  group: string;
  description: string | null;
}

export interface AccessOverview {
  roles: AccessRole[];
  permissions: PermissionDef[];
}
