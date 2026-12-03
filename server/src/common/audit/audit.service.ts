import type { Prisma } from '@prisma/client';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import type { RequestMeta } from '../request-meta.js';
import type { AuthContext } from '../types.js';

export const AuditAction = {
  LOGIN_SUCCEEDED: 'auth.login_succeeded',
  LOGIN_FAILED: 'auth.login_failed',
  LOGOUT: 'auth.logout',
  REFRESH_TOKEN_REUSE: 'auth.refresh_token_reuse',
  PASSWORD_CHANGED: 'auth.password_changed',
  PASSWORD_RESET_REQUESTED: 'auth.password_reset_requested',
  PASSWORD_RESET_UNAVAILABLE: 'auth.password_reset_unavailable',
  PASSWORD_RESET_COMPLETED: 'auth.password_reset_completed',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  USER_ROLES_CHANGED: 'user.roles_changed',
  USER_STATUS_CHANGED: 'user.status_changed',
  USER_PASSWORD_RESET_BY_ADMIN: 'user.password_reset_by_admin',
  PROFILE_UPDATED: 'profile.updated',
  // Module 2 — students
  STUDENT_CREATED: 'student.created',
  STUDENT_UPDATED: 'student.updated',
  STUDENT_PHOTO_UPDATED: 'student.photo_updated',
  EMERGENCY_CONTACTS_UPDATED: 'student.emergency_contacts_updated',
  GUARDIAN_ADDED: 'guardian.added',
  GUARDIAN_UPDATED: 'guardian.updated',
  GUARDIAN_DEACTIVATED: 'guardian.deactivated',
  DOCUMENT_UPLOADED: 'identity_document.uploaded',
  DOCUMENT_ACCESSED: 'identity_document.accessed',
  DOCUMENT_REVOKED: 'identity_document.revoked',
  SKILL_CREATED: 'skill.created',
  SKILL_UPDATED: 'skill.updated',
  SKILL_STATUS_CHANGED: 'skill.status_changed',
  ENROLLMENT_CREATED: 'enrollment.created',
  ENROLLMENT_UPDATED: 'enrollment.updated',
  ENROLLMENT_STATUS_CHANGED: 'enrollment.status_changed',
  // Module 3 — teachers
  TEACHER_CREATED: 'teacher.created',
  TEACHER_UPDATED: 'teacher.updated',
  TEACHER_PHOTO_UPDATED: 'teacher.photo_updated',
  TEACHER_SKILL_ADDED: 'teacher_skill.added',
  TEACHER_SKILL_REMOVED: 'teacher_skill.removed',
  TEACHER_ASSIGNED: 'teacher_assignment.assigned',
  TEACHER_REASSIGNED: 'teacher_assignment.reassigned',
  TEACHER_ASSIGNMENT_ENDED: 'teacher_assignment.ended',
  RECOMMENDATION_CREATED: 'teacher_recommendation.created',
  RECOMMENDATION_DISMISSED: 'teacher_recommendation.dismissed',
  // Module 4 — leads & demos
  LEAD_SOURCE_CREATED: 'lead_source.created',
  LEAD_SOURCE_UPDATED: 'lead_source.updated',
  LEAD_CREATED: 'lead.created',
  LEAD_UPDATED: 'lead.updated',
  LEAD_STATUS_CHANGED: 'lead.status_changed',
  LEAD_INTERACTION_RECORDED: 'lead.interaction_recorded',
  LEAD_CONVERTED: 'lead.converted',
  DEMO_SLOT_CREATED: 'demo_slot.created',
  DEMO_SLOT_UPDATED: 'demo_slot.updated',
  DEMO_SLOT_STATUS_CHANGED: 'demo_slot.status_changed',
  DEMO_BOOKED: 'demo_booking.created',
  DEMO_BOOKING_UPDATED: 'demo_booking.updated',
  DEMO_EVALUATED: 'demo_evaluation.created',
  // Module 5 — batches & scheduling
  BATCH_CREATED: 'batch.created',
  BATCH_UPDATED: 'batch.updated',
  BATCH_STATUS_CHANGED: 'batch.status_changed',
  BATCH_MEMBER_ADDED: 'batch_membership.added',
  BATCH_MEMBER_MOVED: 'batch_membership.moved',
  BATCH_MEMBER_REMOVED: 'batch_membership.removed',
  BATCH_SUBSTITUTE_ADDED: 'batch_substitute.added',
  BATCH_SUBSTITUTE_REMOVED: 'batch_substitute.removed',
  SCHEDULE_CREATED: 'batch_schedule.created',
  SCHEDULE_CHANGED: 'batch_schedule.changed',
  SCHEDULE_ENDED: 'batch_schedule.ended',
  SESSIONS_GENERATED: 'class_sessions.generated',
  SESSION_SUBSTITUTE_ASSIGNED: 'class_session.substitute_assigned',
  SESSION_MAKEUP_CREATED: 'class_session.makeup_created',
  SESSION_RESCHEDULED: 'class_session.rescheduled',
  SESSION_CANCELLED: 'class_session.cancelled',
  SESSION_MEETING_UPDATED: 'class_session.meeting_updated',
  // Settings
  SETTING_CHANGED: 'setting.changed',
  // Module 6 — packages & finance
  PACKAGE_CREATED: 'package.created',
  PACKAGE_UPDATED: 'package.updated',
  PACKAGE_ACTIVATED: 'package.activated',
  PACKAGE_CANCELLED: 'package.cancelled',
  PACKAGE_COMPLETED: 'package.completed',
  PACKAGE_REOPENED: 'package.reopened',
  PACKAGE_EXPIRED: 'package.expired',
  PACKAGE_EXPIRY_CHANGED: 'package.expiry_changed',
  PACKAGE_UNITS_ADJUSTED: 'package.units_adjusted',
  PAYMENT_RECORDED: 'payment.recorded',
  PAYMENT_ADJUSTED: 'payment.adjusted',
  PAYMENT_REFUNDED: 'payment.refunded',
  RECEIPT_ISSUED: 'receipt.issued',
  RECEIPT_VOIDED: 'receipt.voided',
  // Module 7 — attendance
  ATTENDANCE_MATERIALIZED: 'attendance.roster_materialized',
  ATTENDANCE_MARKED: 'attendance.marked',
  ATTENDANCE_FINALIZED: 'attendance.finalized',
  ATTENDANCE_CORRECTED: 'attendance.corrected',
} as const;

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export type AuditEntityType =
  | 'User'
  | 'AuthSession'
  | 'StudentProfile'
  | 'TeacherProfile'
  | 'Guardian'
  | 'IdentityDocument'
  | 'Skill'
  | 'Enrollment'
  | 'TeacherSkill'
  | 'TeacherAssignment'
  | 'TeacherRecommendation'
  | 'LeadSource'
  | 'Lead'
  | 'DemoSlot'
  | 'DemoBooking'
  | 'DemoEvaluation'
  | 'Batch'
  | 'BatchMembership'
  | 'BatchSubstitute'
  | 'BatchSchedule'
  | 'ClassSession'
  | 'SystemSetting'
  | 'Package'
  | 'Payment'
  | 'Receipt'
  | 'Attendance';

interface AuditEntry {
  actor?: Pick<AuthContext, 'userId' | 'roles'> | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | null;
  reason?: string | null;
  metadata?: Prisma.InputJsonValue;
  meta?: RequestMeta;
}

/** Appends an audit record. Pass a transaction client to make it atomic with the change. */
export async function recordAudit(entry: AuditEntry, db: TransactionClient | typeof prisma = prisma) {
  await db.auditLog.create({
    data: {
      actorUserId: entry.actor?.userId ?? null,
      actorRoles: entry.actor?.roles ?? [],
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      reason: entry.reason ?? null,
      ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
      ipAddress: entry.meta?.ipAddress ?? null,
      userAgent: entry.meta?.userAgent ?? null,
    },
  });
}
