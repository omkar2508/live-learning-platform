export const ROLES = ['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT'] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const GUARDIAN_RELATIONSHIPS = ['MOTHER', 'FATHER', 'LEGAL_GUARDIAN', 'GRANDPARENT', 'SIBLING', 'OTHER'] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];

export interface Location {
  area: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
}

export interface Guardian {
  id: string;
  name: string;
  relationship: GuardianRelationship;
  phone: string;
  email: string | null;
  consentMetadata: Record<string, unknown> | null;
  createdAt: string;
  active?: boolean;
  deactivatedAt?: string | null;
  deactivationReason?: string | null;
}

export interface EmergencyContact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  createdAt: string;
}

export interface User {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  emailVerified: boolean;
  status: UserStatus;
  roles: Role[];
  primaryRole: Role | null;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  hasProfilePhoto: boolean;
  adminProfile: { id: string; createdAt: string } | null;
  teacherProfile: { id: string; isMainTeacher: boolean; qualification: string | null; createdAt: string } | null;
  studentProfile: {
    id: string;
    dateOfBirth: string;
    isMinor: boolean;
    location: Location;
    createdAt: string;
    guardians: Guardian[];
    emergencyContacts: EmergencyContact[];
  } | null;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}
