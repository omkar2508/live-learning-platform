import type { EmergencyContact, Guardian, Location, Role, UserStatus } from './user';

export type SkillStatus = 'ACTIVE' | 'INACTIVE';
export type EnrollmentStatus = 'ACTIVE' | 'INACTIVE';
export type TeacherType = 'MAIN_TEACHER' | 'SUB_TEACHER';
export type StudentView = 'full' | 'staff' | 'assigned' | 'self';

export const IDENTITY_DOCUMENT_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENSE', 'VOTER_ID', 'OTHER'] as const;
export type IdentityDocumentType = (typeof IDENTITY_DOCUMENT_TYPES)[number];

export interface Skill {
  id: string;
  name: string;
  description: string | null;
  status: SkillStatus;
  createdAt: string;
  updatedAt: string;
  activeEnrollments?: number;
  qualifiedTeachers?: number;
}

export interface EnrollmentSummary {
  id: string;
  studentProfileId: string;
  skill: { id: string; name: string; status: SkillStatus };
  status: EnrollmentStatus;
  enrolledAt: string;
  inactivatedAt: string | null;
  currentTeacher: { assignmentId: string; teacherProfileId: string; fullName: string; since: string } | null;
}

export interface EnrollmentDetail extends EnrollmentSummary {
  student: { id: string; code: string; fullName: string };
  statusHistory?: {
    id: string;
    fromStatus: EnrollmentStatus | null;
    toStatus: EnrollmentStatus;
    reason: string | null;
    changedBy: { userId: string; fullName: string };
    createdAt: string;
  }[];
}

export interface StudentListItem {
  id: string;
  code: string;
  fullName: string;
  phone: string;
  email?: string | null;
  dateOfBirth: string;
  isMinor: boolean;
  city?: string | null;
  skills: { id: string; name: string }[];
  status: UserStatus;
  hasProfilePhoto: boolean;
  createdAt: string;
}

export interface IdentityDocument {
  id: string;
  documentType: IdentityDocumentType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  revoked: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
}

/** Sections are present only when the viewer may see them (server-side projection). */
export interface StudentDetail {
  id: string;
  code: string;
  view: StudentView;
  fullName: string;
  phone: string;
  dateOfBirth: string;
  age: number;
  isMinor: boolean;
  hasProfilePhoto: boolean;
  status: UserStatus;
  createdAt: string;
  emergencyContacts: (EmergencyContact & { updatedAt?: string })[];
  enrollments: EnrollmentSummary[];
  email?: string | null;
  emailVerified?: boolean;
  location?: Location;
  guardians?: Guardian[];
  documents?: IdentityDocument[];
  account?: {
    userId: string;
    roles: Role[];
    mustChangePassword: boolean;
    lastLoginAt: string | null;
    userCreatedAt: string;
    updatedAt: string;
  };
}

export interface TeacherListItem {
  id: string;
  code: string;
  fullName: string;
  phone: string;
  email: string | null;
  qualification: string | null;
  teacherType: TeacherType;
  skills: { id: string; name: string }[];
  status: UserStatus;
  currentAssignments: number;
  hasProfilePhoto: boolean;
  createdAt: string;
}

export interface TeacherSkillRecord {
  id: string;
  skill: { id: string; name: string; status: SkillStatus };
  active: boolean;
  addedAt: string;
  removedAt: string | null;
  removedBy?: { userId: string; fullName: string } | null;
}

export interface TeacherDetail extends TeacherListItem {
  emailVerified: boolean;
  teacherSkills: TeacherSkillRecord[];
  account?: { userId: string; roles: Role[]; mustChangePassword: boolean; lastLoginAt: string | null; updatedAt: string };
}

export interface TeacherAssignment {
  id: string;
  enrollmentId: string;
  isCurrent: boolean;
  teacher: { teacherProfileId: string; fullName: string; isMainTeacher: boolean };
  assignedBy: { userId: string; fullName: string };
  startAt: string;
  endAt: string | null;
  reason: string | null;
  endReason: string | null;
  endedBy: { userId: string; fullName: string } | null;
}

export interface TeacherAssignmentWithStudent extends TeacherAssignment {
  enrollmentStatus: EnrollmentStatus;
  skill: { id: string; name: string };
  student: { id: string; code: string; fullName: string; phone: string };
}

export interface TeacherRecommendation {
  id: string;
  enrollmentId: string;
  teacher: { teacherProfileId: string; fullName: string };
  recommendedBy: { userId: string; fullName: string };
  reason: string | null;
  status: 'PENDING' | 'ACCEPTED' | 'DISMISSED';
  resolvedBy: { userId: string; fullName: string } | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  assignmentId: string | null;
  createdAt: string;
}

/** Returned once when an account is created; null if an existing person was linked. */
export interface CreatedWithCredentials {
  temporaryPassword: string | null;
  linkedExistingUser: boolean;
}

export interface ExistingUserConflict {
  userId: string;
  fullName: string;
  roles: Role[];
  status: UserStatus;
}
