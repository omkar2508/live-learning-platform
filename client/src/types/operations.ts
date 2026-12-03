import type { Role } from './user';

// ---------------------------------------------------------------------------
// Module 4 — leads & demos
// ---------------------------------------------------------------------------

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'DEMO_BOOKED', 'DEMO_DONE', 'CONVERTED', 'CLOSED'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const INTERACTION_TYPES = ['PHONE_CALL', 'WHATSAPP', 'EMAIL', 'IN_PERSON', 'OTHER'] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];
export type FollowUpState = 'overdue' | 'today' | 'upcoming' | null;
export type DemoMode = 'ONE_TO_ONE' | 'GROUP';
export type DemoSlotStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
export type DemoBookingStatus = 'BOOKED' | 'ATTENDED' | 'ABSENT' | 'CANCELLED';
export const EVALUATION_STATUSES = ['SUITABLE', 'NEEDS_PRACTICE', 'NOT_SUITABLE', 'FURTHER_EVALUATION_REQUIRED'] as const;
export type EvaluationStatus = (typeof EVALUATION_STATUSES)[number];

/** Mirror of the server's manual lifecycle transitions (UX only; the API enforces them). */
export const LEAD_MANUAL_TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  NEW: ['CONTACTED', 'CLOSED'],
  CONTACTED: ['CLOSED'],
  DEMO_BOOKED: ['CONTACTED', 'CLOSED'],
  DEMO_DONE: ['CONTACTED', 'CLOSED'],
  CLOSED: ['CONTACTED'],
  CONVERTED: [],
};

export interface LeadSource {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  sortOrder: number;
}

export interface Lead {
  id: string;
  code: string;
  fullName: string;
  phone: string;
  email: string | null;
  interestedSkill: { id: string; name: string };
  source: { id: string; name: string };
  status: LeadStatus;
  lastContactAt: string | null;
  nextFollowUpAt: string | null;
  followUpState: FollowUpState;
  createdAt: string;
  updatedAt: string;
}

export interface LeadDetail extends Lead {
  notes: string | null;
  closedReason: string | null;
  createdBy: { userId: string; fullName: string };
  statusHistory: { id: string; fromStatus: LeadStatus | null; toStatus: LeadStatus; reason: string | null; changedBy: { fullName: string }; createdAt: string }[];
  bookings: {
    id: string;
    status: DemoBookingStatus;
    bookedAt: string;
    cancelReason: string | null;
    slot: { id: string; skill: string; scheduledStartAt: string; durationMinutes: number; timezone: string; status: DemoSlotStatus; mainTeacher: string };
    evaluation: {
      id: string;
      evaluationStatus: EvaluationStatus;
      skillLevel: string;
      recommendation: string;
      recommendedSubTeacher: { teacherProfileId: string; fullName: string } | null;
      evaluatedAt: string;
    } | null;
  }[];
  conversion: {
    convertedAt: string;
    studentProfileId: string | null;
    studentCode: string | null;
    studentName: string | null;
    enrollmentId: string | null;
    pendingSteps: PendingStep[];
  } | null;
  existingIdentity: { userId: string; fullName: string; roles: Role[]; studentProfileId: string | null } | null;
}

export type PendingStep = 'TEACHER_ASSIGNMENT' | 'BATCH_MEMBERSHIP';

export interface LeadSummary {
  total: number;
  byStatus: Record<LeadStatus, number>;
  followUpsDueToday: number;
  overdueFollowUps: number;
}

export interface Interaction {
  id: string;
  interactionType: InteractionType;
  interactionDate: string;
  notes: string;
  nextFollowUpAt: string | null;
  createdBy: { fullName: string };
  createdAt: string;
}

export interface DemoSlot {
  id: string;
  skill: { id: string; name: string };
  mainTeacher: { teacherProfileId: string; fullName: string };
  scheduledStartAt: string;
  scheduledEndAt: string;
  localDate: string;
  localStartTime: string;
  timezone: string;
  durationMinutes: number;
  mode: DemoMode;
  capacity: number;
  booked: number;
  available: number;
  status: DemoSlotStatus;
  notes: string | null;
  cancelReason: string | null;
}

export interface DemoSlotDetail extends DemoSlot {
  bookings: {
    id: string;
    status: DemoBookingStatus;
    bookedAt: string;
    notes: string | null;
    cancelReason: string | null;
    lead: { id: string; code: string; fullName: string; phone: string; status: LeadStatus };
    evaluation: { id: string; evaluationStatus: EvaluationStatus } | null;
  }[];
}

export interface DemoEvaluation {
  id: string;
  demoBookingId: string;
  evaluatedBy: { fullName: string };
  evaluationStatus: EvaluationStatus;
  skillLevel: string;
  learningReadiness: string | null;
  performanceNotes: string;
  recommendation: string;
  recommendedSubTeacher: { teacherProfileId: string; fullName: string } | null;
  recommendationReason: string | null;
  evaluatedAt: string;
}

export interface ConversionResult {
  studentProfileId: string;
  enrollmentId: string;
  identity: 'created' | 'reused';
  enrollmentOutcome: 'created' | 'reactivated' | 'reused';
  temporaryPassword: string | null;
  pendingSteps: PendingStep[];
}

// ---------------------------------------------------------------------------
// Module 5 — batches & sessions
// ---------------------------------------------------------------------------

export const BATCH_STATUSES = ['UPCOMING', 'ACTIVE', 'COMPLETED', 'INACTIVE'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];
export const BATCH_TRANSITIONS: Record<BatchStatus, BatchStatus[]> = {
  UPCOMING: ['ACTIVE', 'INACTIVE'],
  ACTIVE: ['COMPLETED', 'INACTIVE'],
  INACTIVE: ['UPCOMING', 'ACTIVE'],
  COMPLETED: [],
};
export type SessionStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'RESCHEDULED';
export type SessionType = 'REGULAR' | 'MAKE_UP';
export type MeetingProvider = 'GOOGLE_MEET' | 'ZOOM' | 'OTHER';

export interface Batch {
  id: string;
  name: string;
  skill: { id: string; name: string; status: string };
  primaryTeacher: { teacherProfileId: string; fullName: string };
  startDate: string;
  endDate: string;
  description: string | null;
  status: BatchStatus;
  activeMembers: number;
  upcomingSessions: number;
  createdAt: string;
}

export interface BatchDetail extends Batch {
  view: 'full' | 'teacher' | 'member';
  substitutes: { id: string; teacherProfileId: string; fullName: string; addedAt: string }[];
}

export interface Membership {
  id: string;
  batch: { id: string; name: string };
  enrollmentId: string;
  enrollmentStatus: string;
  skill: { id: string; name: string };
  student: { id: string; code: string; fullName: string; phone?: string };
  status: 'ACTIVE' | 'ENDED';
  isOpen: boolean;
  startAt: string;
  endAt: string | null;
  reason: string | null;
  endReason: string | null;
  assignedBy: { fullName: string };
  endedBy: { fullName: string } | null;
}

export interface BatchSubstitute {
  id: string;
  teacherProfileId: string;
  fullName: string;
  teacherStatus: string;
  active: boolean;
  addedAt: string;
  removedAt: string | null;
}

export interface BatchSchedule {
  id: string;
  batchId: string;
  dayOfWeek: number;
  startTime: string;
  durationMinutes: 60 | 120;
  timezone: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  status: 'ACTIVE' | 'ENDED';
  endedAt: string | null;
  endReason: string | null;
  replacedById: string | null;
  createdAt: string;
}

export interface ClassSession {
  id: string;
  batch: { id: string; name: string; status: BatchStatus };
  skill: { id: string; name: string };
  sessionType: SessionType;
  status: SessionStatus;
  scheduledStartAt: string;
  scheduledEndAt: string;
  localDate: string;
  localStartTime: string;
  timezone: string;
  durationMinutes: number;
  primaryTeacher: { teacherProfileId: string; fullName: string };
  scheduledTeacher: { teacherProfileId: string; fullName: string };
  actualTeacher: { teacherProfileId: string; fullName: string };
  isSubstituted: boolean;
  studentCount: number;
  originalSessionId: string | null;
  statusReason: string | null;
  hasMeetingLink: boolean;
  meetingProvider?: MeetingProvider | null;
  meetingUrl?: string | null;
}

export interface ClassSessionDetail extends ClassSession {
  access: 'full' | 'teacher' | 'substitute' | 'student';
  related: { id: string; scheduledStartAt: string; status: SessionStatus; timezone: string; relation: 'original' | 'rescheduledTo' }[];
  statusChangedBy?: { fullName: string } | null;
  statusChangedAt?: string | null;
  roster?: { enrollmentId: string; studentName: string; skill: string; enrollmentStatus: string; studentProfileId?: string; studentCode?: string; phone?: string }[];
  teacherHistory?: { id: string; from: { fullName: string }; to: { fullName: string }; reason: string | null; changedBy: { fullName: string }; createdAt: string }[];
}
