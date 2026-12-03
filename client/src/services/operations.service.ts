import type {
  Batch,
  BatchDetail,
  BatchSchedule,
  BatchStatus,
  BatchSubstitute,
  ClassSession,
  ClassSessionDetail,
  ConversionResult,
  DemoEvaluation,
  DemoMode,
  DemoSlot,
  DemoSlotDetail,
  EvaluationStatus,
  Interaction,
  InteractionType,
  Lead,
  LeadDetail,
  LeadSource,
  LeadStatus,
  LeadSummary,
  MeetingProvider,
  Membership,
  SessionStatus,
  SessionType,
} from '@/types/operations';
import type { Paginated } from '@/types/user';
import { api } from './api';
import type { ContactInput, GuardianInput, LocationInput } from './academy.service';

type Data<T> = { data: T };
const get = async <T>(url: string, params?: object) => (await api.get<Data<T>>(url, { params })).data.data;
const post = async <T>(url: string, body?: unknown) => (await api.post<Data<T>>(url, body)).data.data;
const patch = async <T>(url: string, body?: unknown) => (await api.patch<Data<T>>(url, body)).data.data;
const list = async <T>(url: string, params?: object) => (await api.get<Paginated<T>>(url, { params })).data;

export interface LeadInput {
  fullName: string;
  phone: string;
  email?: string | null;
  interestedSkillId: string;
  sourceId: string;
  notes?: string | null;
  nextFollowUpAt?: string | null;
}

export interface LeadListParams {
  search?: string;
  status?: LeadStatus;
  skillId?: string;
  sourceId?: string;
  followUp?: 'overdue' | 'today' | 'upcoming' | 'none';
  createdFrom?: string;
  createdTo?: string;
  sort?: 'createdAt' | 'nextFollowUpAt';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface ConvertInput {
  existingUserId?: string;
  email?: string | null;
  emailVerified?: boolean;
  studentProfile?: LocationInput & { dateOfBirth: string; emergencyContacts: Omit<ContactInput, 'id'>[]; guardians: GuardianInput[] };
  teacherProfileId?: string;
  assignmentReason?: string;
  batchId?: string;
  membershipReason?: string;
}

export const leadsService = {
  sources: () => get<LeadSource[]>('/lead-sources'),
  summary: () => get<LeadSummary>('/leads/summary'),
  list: (params: LeadListParams) => list<Lead>('/leads', params),
  get: (id: string) => get<LeadDetail>(`/leads/${id}`),
  create: (input: LeadInput) => post<Lead>('/leads', input),
  update: (id: string, input: Partial<LeadInput>) => patch<Lead>(`/leads/${id}`, input),
  setStatus: (id: string, input: { status: LeadStatus; reason?: string }) => patch<Lead>(`/leads/${id}/status`, input),
  interactions: (id: string) => get<Interaction[]>(`/leads/${id}/interactions`),
  addInteraction: (id: string, input: { interactionType: InteractionType; notes: string; interactionDate?: string; nextFollowUpAt?: string | null }) =>
    post<Interaction>(`/leads/${id}/interactions`, input),
  convert: (id: string, input: ConvertInput) => post<ConversionResult>(`/leads/${id}/convert`, input),
};

export interface DemoSlotInput {
  skillId: string;
  mainTeacherProfileId: string;
  date: string;
  startTime: string;
  timezone?: string;
  durationMinutes: number;
  mode: DemoMode;
  capacity: number;
  notes?: string | null;
}

export interface EvaluationInput {
  evaluationStatus: EvaluationStatus;
  skillLevel: string;
  learningReadiness?: string;
  performanceNotes: string;
  recommendation: string;
  recommendedSubTeacherProfileId?: string;
  recommendationReason?: string;
}

export const demosService = {
  slots: (params: { from?: string; to?: string; status?: string; skillId?: string; available?: boolean; page?: number; pageSize?: number }) =>
    list<DemoSlot>('/demo-slots', params),
  slot: (id: string) => get<DemoSlotDetail>(`/demo-slots/${id}`),
  createSlot: (input: DemoSlotInput) => post<DemoSlot>('/demo-slots', input),
  updateSlot: (id: string, input: Partial<DemoSlotInput>) => patch<DemoSlot>(`/demo-slots/${id}`, input),
  setSlotStatus: (id: string, input: { status: 'COMPLETED' | 'CANCELLED'; reason?: string }) => patch<DemoSlot>(`/demo-slots/${id}/status`, input),
  book: (input: { leadId: string; demoSlotId: string; notes?: string }) => post<unknown>('/demo-bookings', input),
  updateBooking: (id: string, input: { status?: 'ATTENDED' | 'ABSENT' | 'CANCELLED'; notes?: string | null; reason?: string }) => patch<unknown>(`/demo-bookings/${id}`, input),
  evaluation: (bookingId: string) => get<DemoEvaluation | null>(`/demo-bookings/${bookingId}/evaluation`),
  evaluate: (bookingId: string, input: EvaluationInput) => post<DemoEvaluation>(`/demo-bookings/${bookingId}/evaluation`, input),
};

export interface ScheduleInput {
  dayOfWeek: number;
  startTime: string;
  durationMinutes: 60 | 120;
  timezone?: string;
}

export interface BatchInput {
  name: string;
  skillId: string;
  primaryTeacherProfileId: string;
  startDate: string;
  endDate: string;
  description?: string;
  schedules: ScheduleInput[];
}

export const batchesService = {
  list: (params: { search?: string; skillId?: string; teacherProfileId?: string; status?: BatchStatus; sort?: string; order?: string; page?: number; pageSize?: number }) =>
    list<Batch>('/batches', params),
  get: (id: string) => get<BatchDetail>(`/batches/${id}`),
  create: (input: BatchInput) => post<Batch>('/batches', input),
  update: (id: string, input: { name?: string; description?: string | null; startDate?: string; endDate?: string; primaryTeacherProfileId?: string; reason?: string }) =>
    patch<Batch>(`/batches/${id}`, input),
  setStatus: (id: string, input: { status: BatchStatus; reason: string }) => patch<Batch>(`/batches/${id}/status`, input),
  members: (id: string, status: 'active' | 'ended' | 'all' = 'active') => get<Membership[]>(`/batches/${id}/members`, { status }),
  addMember: (id: string, input: { enrollmentId: string; reason?: string }) => post<Membership>(`/batches/${id}/members`, input),
  moveMember: (membershipId: string, input: { batchId: string; reason: string }) => patch<Membership>(`/batch-memberships/${membershipId}`, input),
  closeMember: (membershipId: string, reason: string) => patch<Membership>(`/batch-memberships/${membershipId}/close`, { reason }),
  enrollmentHistory: (enrollmentId: string) => get<Membership[]>(`/enrollments/${enrollmentId}/batch-history`),
  substitutes: (id: string) => get<BatchSubstitute[]>(`/batches/${id}/substitutes`),
  addSubstitute: (id: string, teacherProfileId: string) => post<unknown>(`/batches/${id}/substitutes`, { teacherProfileId }),
  removeSubstitute: async (id: string, substituteId: string) => (await api.delete(`/batches/${id}/substitutes/${substituteId}`)).data,
  schedules: (id: string) => get<BatchSchedule[]>(`/batches/${id}/schedules`),
  addSchedule: (id: string, input: ScheduleInput & { effectiveFrom?: string }) => post<{ schedule: BatchSchedule; sessionsGenerated: number }>(`/batches/${id}/schedules`, input),
  changeSchedule: (scheduleId: string, input: Partial<ScheduleInput> & { effectiveFrom?: string; reason?: string }) =>
    patch<{ schedule: BatchSchedule; sessionsCancelled: number; sessionsGenerated: number }>(`/batch-schedules/${scheduleId}`, input),
  endSchedule: (scheduleId: string, input: { effectiveUntil?: string; reason: string }) => patch<{ sessionsCancelled: number }>(`/batch-schedules/${scheduleId}/end`, input),
  generateSessions: (id: string) => post<{ sessionsGenerated: number }>(`/batches/${id}/generate-sessions`),
  makeUp: (
    id: string,
    input: { date: string; startTime: string; timezone?: string; durationMinutes: 60 | 120; teacherProfileId: string; enrollmentIds: string[]; originalSessionId?: string; reason?: string },
  ) => post<ClassSession>(`/batches/${id}/make-up-sessions`, input),
};

export const sessionsService = {
  list: (params: { from: string; to: string; batchId?: string; skillId?: string; teacherProfileId?: string; status?: SessionStatus; sessionType?: SessionType; page?: number; pageSize?: number }) =>
    list<ClassSession>('/class-sessions', params),
  get: (id: string) => get<ClassSessionDetail>(`/class-sessions/${id}`),
  substitute: (id: string, input: { teacherProfileId: string; reason?: string }) => post<ClassSession>(`/class-sessions/${id}/substitute`, input),
  reschedule: (id: string, input: { date: string; startTime: string; timezone?: string; durationMinutes?: 60 | 120; teacherProfileId?: string; reason: string }) =>
    post<{ original: ClassSession; session: ClassSession }>(`/class-sessions/${id}/reschedule`, input),
  cancel: (id: string, reason: string) => post<ClassSession>(`/class-sessions/${id}/cancel`, { reason }),
  meeting: (id: string, input: { meetingProvider: MeetingProvider | null; meetingUrl: string | null }) => patch<ClassSession>(`/class-sessions/${id}/meeting`, input),
  join: (id: string) => post<{ meetingProvider: MeetingProvider; meetingUrl: string }>(`/class-sessions/${id}/join`),
};
