import { EnrollmentStatus, type Prisma } from '@prisma/client';
import type { StudentView } from '../../common/rbac/policies.js';
import { deriveRoles } from '../../common/rbac/roles.js';
import { ageOn, isMinor, toIsoDate } from './student.rules.js';

/** Short, human-friendly reference shown in the UI (the UUID stays the real key). */
export function studentCode(id: string) {
  return `STU-${id.slice(0, 8).toUpperCase()}`;
}

const currentAssignmentInclude = {
  where: { endAt: null },
  include: { teacherProfile: { include: { user: { select: { fullName: true } } } } },
} satisfies Prisma.Enrollment$teacherAssignmentsArgs;

export const enrollmentSummaryInclude = {
  skill: true,
  teacherAssignments: currentAssignmentInclude,
} satisfies Prisma.EnrollmentInclude;

type EnrollmentWithCurrent = Prisma.EnrollmentGetPayload<{ include: typeof enrollmentSummaryInclude }>;

export function toEnrollmentSummary(e: EnrollmentWithCurrent) {
  const current = e.teacherAssignments[0];
  return {
    id: e.id,
    studentProfileId: e.studentProfileId,
    skill: { id: e.skill.id, name: e.skill.name, status: e.skill.status },
    status: e.status,
    enrolledAt: e.enrolledAt,
    inactivatedAt: e.inactivatedAt,
    currentTeacher: current
      ? {
          assignmentId: current.id,
          teacherProfileId: current.teacherProfileId,
          fullName: current.teacherProfile.user.fullName,
          since: current.startAt,
        }
      : null,
  };
}

export const studentListInclude = {
  user: { select: { id: true, fullName: true, phone: true, email: true, status: true, profilePhotoFileId: true } },
  enrollments: {
    where: { status: EnrollmentStatus.ACTIVE },
    include: { skill: { select: { id: true, name: true } } },
    orderBy: { enrolledAt: 'asc' },
  },
} satisfies Prisma.StudentProfileInclude;

type StudentListRow = Prisma.StudentProfileGetPayload<{ include: typeof studentListInclude }>;

/** Listing row. Sub-Teachers ('assigned') never receive email or location. */
export function toStudentListItem(s: StudentListRow, view: StudentView) {
  const restricted = view === 'assigned';
  return {
    id: s.id,
    code: studentCode(s.id),
    fullName: s.user.fullName,
    phone: s.user.phone,
    email: restricted ? undefined : s.user.email,
    dateOfBirth: toIsoDate(s.dateOfBirth),
    isMinor: isMinor(s.dateOfBirth),
    city: restricted ? undefined : s.city,
    skills: s.enrollments.map((e) => e.skill),
    status: s.user.status,
    hasProfilePhoto: s.user.profilePhotoFileId !== null,
    createdAt: s.createdAt,
  };
}

export const studentDetailInclude = {
  user: {
    include: { adminProfile: { select: { id: true } }, teacherProfile: { select: { isMainTeacher: true } }, studentProfile: { select: { id: true } } },
  },
  guardians: { orderBy: { createdAt: 'asc' } },
  emergencyContacts: { orderBy: { createdAt: 'asc' } },
  enrollments: { include: enrollmentSummaryInclude, orderBy: { enrolledAt: 'asc' } },
  identityDocuments: { include: { file: true }, orderBy: { createdAt: 'desc' } },
} satisfies Prisma.StudentProfileInclude;

export type StudentDetailRow = Prisma.StudentProfileGetPayload<{ include: typeof studentDetailInclude }>;

export function toGuardianDto(g: StudentDetailRow['guardians'][number]) {
  return {
    id: g.id,
    name: g.name,
    relationship: g.relationship,
    phone: g.phone,
    email: g.email,
    consentMetadata: g.consentMetadata,
    active: g.deactivatedAt === null,
    deactivatedAt: g.deactivatedAt,
    deactivationReason: g.deactivationReason,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  };
}

export function toEmergencyContactDto(c: StudentDetailRow['emergencyContacts'][number]) {
  return { id: c.id, name: c.name, relationship: c.relationship, phone: c.phone, createdAt: c.createdAt, updatedAt: c.updatedAt };
}

export function toDocumentDto(d: StudentDetailRow['identityDocuments'][number]) {
  return {
    id: d.id,
    documentType: d.documentType,
    fileName: d.file.originalName,
    mimeType: d.file.mimeType,
    sizeBytes: d.file.sizeBytes,
    uploadedAt: d.createdAt,
    revoked: d.revokedAt !== null,
    revokedAt: d.revokedAt,
    revokeReason: d.revokeReason,
  };
}

/**
 * Field-level projection of a student record. Sections are omitted (not nulled) when
 * the viewer may not see them, so clients can tell "hidden" from "empty".
 */
export function toStudentDetail(s: StudentDetailRow, view: StudentView, options: { teacherProfileId?: string | null } = {}) {
  const enrollments =
    view === 'assigned'
      ? s.enrollments.filter((e) => e.teacherAssignments.some((a) => a.teacherProfileId === options.teacherProfileId))
      : s.enrollments;

  const base = {
    id: s.id,
    code: studentCode(s.id),
    view,
    fullName: s.user.fullName,
    phone: s.user.phone,
    dateOfBirth: toIsoDate(s.dateOfBirth),
    age: ageOn(s.dateOfBirth),
    isMinor: isMinor(s.dateOfBirth),
    hasProfilePhoto: s.user.profilePhotoFileId !== null,
    status: s.user.status,
    createdAt: s.createdAt,
    emergencyContacts: s.emergencyContacts.map(toEmergencyContactDto),
    enrollments: enrollments.map(toEnrollmentSummary),
  };
  if (view === 'assigned') return base;

  const personal = {
    email: s.user.email,
    emailVerified: s.user.emailVerifiedAt !== null,
    location: { area: s.area, city: s.city, state: s.state, pinCode: s.pinCode },
    guardians: s.guardians.filter((g) => g.deactivatedAt === null).map(toGuardianDto),
  };
  if (view === 'self') return { ...base, ...personal };

  const documents = s.identityDocuments.filter((d) => view === 'full' || d.revokedAt === null).map(toDocumentDto);
  if (view === 'staff') return { ...base, ...personal, documents };

  return {
    ...base,
    ...personal,
    documents,
    account: {
      userId: s.user.id,
      roles: deriveRoles(s.user),
      mustChangePassword: s.user.mustChangePassword,
      lastLoginAt: s.user.lastLoginAt,
      userCreatedAt: s.user.createdAt,
      updatedAt: s.updatedAt,
    },
  };
}
