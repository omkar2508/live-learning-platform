import { DemoBookingStatus, EnrollmentStatus, LeadStatus, Prisma, RecommendationStatus, SkillStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { assignTeacherInTx } from '../assignments/assignments.service.js';
import { addMembershipInTx } from '../batches/batches.service.js';
import { isMinor } from '../students/student.rules.js';
import { emergencyContactCreateData, guardianCreateData } from '../students/student-profile.service.js';
import { materializeIdentity, prepareIdentity } from '../users/identity.service.js';
import type { ConvertLeadInput } from './leads.schemas.js';
import { changeLeadStatus, pendingConversionSteps } from './leads.service.js';

/** Reuses an ACTIVE enrollment, reactivates an INACTIVE one, or creates it — never duplicates. */
async function ensureEnrollment(tx: TransactionClient, studentProfileId: string, skillId: string, actorUserId: string) {
  const skill = await tx.skill.findUniqueOrThrow({ where: { id: skillId } });
  const existing = await tx.enrollment.findUnique({ where: { studentProfileId_skillId: { studentProfileId, skillId } } });
  if (existing?.status === EnrollmentStatus.ACTIVE) return { enrollment: existing, outcome: 'reused' as const };
  if (skill.status !== SkillStatus.ACTIVE) throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is not open for enrollment`);
  if (existing) {
    const enrollment = await tx.enrollment.update({
      where: { id: existing.id },
      data: {
        status: EnrollmentStatus.ACTIVE,
        inactivatedAt: null,
        statusChanges: { create: { fromStatus: EnrollmentStatus.INACTIVE, toStatus: EnrollmentStatus.ACTIVE, reason: 'Reactivated by lead conversion', changedByUserId: actorUserId } },
      },
    });
    return { enrollment, outcome: 'reactivated' as const };
  }
  const enrollment = await tx.enrollment.create({
    data: {
      studentProfileId,
      skillId,
      statusChanges: { create: { fromStatus: null, toStatus: EnrollmentStatus.ACTIVE, reason: 'Enrolled by lead conversion', changedByUserId: actorUserId } },
    },
  });
  return { enrollment, outcome: 'created' as const };
}

/**
 * Converts a lead that has completed and been evaluated in a demo:
 * identity (create or explicitly confirmed reuse) → StudentProfile (create or reuse) →
 * Enrollment (create/reactivate/reuse) → optional teacher assignment (Module 3) →
 * optional batch membership (Module 5) → lead CONVERTED, linked to the student.
 *
 * Everything runs in ONE transaction: if any step fails nothing is created and the lead
 * stays DEMO_DONE. Steps not provided remain visible pending steps (derived, not stored).
 */
export async function convertLead(actor: AuthContext, leadId: string, input: ConvertLeadInput, meta: RequestMeta) {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) throw AppError.notFound('Lead not found');
  if (lead.status === LeadStatus.CONVERTED) throw new AppError(409, ErrorCode.LEAD_NOT_CONVERTIBLE, 'This lead has already been converted');
  if (lead.status !== LeadStatus.DEMO_DONE) {
    throw new AppError(409, ErrorCode.LEAD_NOT_CONVERTIBLE, 'Only leads that completed an evaluated demo can be converted');
  }

  // Password hashing (if a new identity is needed) happens before the transaction.
  const prepared = await prepareIdentity(
    { fullName: lead.fullName, phone: lead.phone, email: input.email ?? lead.email, emailVerified: input.emailVerified, ...(input.existingUserId ? { existingUserId: input.existingUserId } : {}) },
    'studentProfile',
    { reuseExistingProfile: true },
  );
  const needsProfile = prepared.mode === 'new' || !prepared.existingProfileId;
  if (needsProfile && !input.studentProfile) {
    throw AppError.badRequest('Student details (date of birth and emergency contact) are required to create the student profile', [
      { path: 'studentProfile', message: 'Required for a new student' },
    ]);
  }
  if (needsProfile && input.studentProfile && isMinor(input.studentProfile.dateOfBirth) && input.studentProfile.guardians.length === 0) {
    throw new AppError(400, ErrorCode.GUARDIAN_REQUIRED, 'A student under 18 must have at least one guardian');
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leads WHERE id = ${leadId}::uuid FOR UPDATE`;
      const locked = await tx.lead.findUniqueOrThrow({ where: { id: leadId } });
      if (locked.status !== LeadStatus.DEMO_DONE) throw new AppError(409, ErrorCode.LEAD_NOT_CONVERTIBLE, 'The lead changed meanwhile; refresh and try again');

      const evaluated = await tx.demoBooking.findFirst({
        where: { leadId, status: DemoBookingStatus.ATTENDED, evaluation: { isNot: null } },
        include: { evaluation: true, demoSlot: { include: { mainTeacher: { select: { userId: true } } } } },
        orderBy: { bookedAt: 'desc' },
      });
      if (!evaluated?.evaluation) throw new AppError(409, ErrorCode.LEAD_NOT_CONVERTIBLE, 'The lead has no demo evaluation');

      const userId = await materializeIdentity(tx, prepared, { fullName: lead.fullName, phone: lead.phone, email: input.email ?? lead.email, emailVerified: input.emailVerified });
      let studentProfileId = prepared.mode === 'existing' ? prepared.existingProfileId : null;
      if (!studentProfileId) {
        const sp = input.studentProfile!;
        const created = await tx.studentProfile.create({
          data: {
            userId,
            dateOfBirth: sp.dateOfBirth,
            area: sp.area ?? null,
            city: sp.city ?? null,
            state: sp.state ?? null,
            pinCode: sp.pinCode ?? null,
            guardians: { create: sp.guardians.map((g) => guardianCreateData(g, actor.userId)) },
            emergencyContacts: { create: sp.emergencyContacts.map(emergencyContactCreateData) },
          },
        });
        studentProfileId = created.id;
      }

      const { enrollment, outcome } = await ensureEnrollment(tx, studentProfileId, lead.interestedSkillId, actor.userId);

      let assignmentId: string | null = null;
      if (input.teacherProfileId) {
        const assignment = await assignTeacherInTx(tx, actor, enrollment.id, { teacherProfileId: input.teacherProfileId, reason: input.assignmentReason ?? 'Assigned at lead conversion' }, meta);
        assignmentId = assignment.id;
      } else if (evaluated.evaluation.recommendedSubTeacherProfileId) {
        // Carry the Main Teacher's suggestion forward as a pending Module 3 recommendation — never an assignment.
        const hasOpen = await tx.teacherAssignment.count({ where: { enrollmentId: enrollment.id, endAt: null } });
        if (!hasOpen) {
          await tx.teacherRecommendation.create({
            data: {
              enrollmentId: enrollment.id,
              recommendedTeacherProfileId: evaluated.evaluation.recommendedSubTeacherProfileId,
              recommendedByUserId: evaluated.demoSlot.mainTeacher.userId,
              reason: evaluated.evaluation.recommendationReason ?? 'Recommended in demo evaluation',
              status: RecommendationStatus.PENDING,
            },
          });
        }
      }

      let membershipId: string | null = null;
      if (input.batchId) {
        const membership = await addMembershipInTx(tx, actor, input.batchId, { enrollmentId: enrollment.id, reason: input.membershipReason ?? 'Added at lead conversion' }, meta);
        membershipId = membership.id;
      }

      await changeLeadStatus(tx, leadId, LeadStatus.DEMO_DONE, LeadStatus.CONVERTED, actor.userId, 'Converted to student', {
        convertedAt: new Date(),
        convertedStudentProfile: { connect: { id: studentProfileId } },
        convertedEnrollment: { connect: { id: enrollment.id } },
        nextFollowUpAt: null,
      });
      await recordAudit(
        {
          actor,
          action: AuditAction.LEAD_CONVERTED,
          entityType: 'Lead',
          entityId: leadId,
          metadata: {
            userId,
            studentProfileId,
            enrollmentId: enrollment.id,
            identity: prepared.mode === 'new' ? 'created' : 'reused',
            profile: prepared.mode === 'existing' && prepared.existingProfileId ? 'reused' : 'created',
            enrollment: outcome,
            assignmentId,
            membershipId,
            evaluationId: evaluated.evaluation.id,
          },
          meta,
        },
        tx,
      );
      return { userId, studentProfileId, enrollmentId: enrollment.id, enrollmentOutcome: outcome, assignmentId, membershipId };
    });

    return {
      ...result,
      identity: prepared.mode === 'new' ? 'created' : 'reused',
      temporaryPassword: prepared.mode === 'new' ? prepared.temporaryPassword : null,
      pendingSteps: await pendingConversionSteps(prisma, result.enrollmentId),
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw AppError.conflict('A concurrent change created a conflicting record; refresh and try again');
    }
    throw err;
  }
}
