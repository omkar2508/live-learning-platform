import type {
  CreatedWithCredentials,
  EnrollmentDetail,
  EnrollmentStatus,
  EnrollmentSummary,
  IdentityDocument,
  IdentityDocumentType,
  Skill,
  SkillStatus,
  StudentDetail,
  StudentListItem,
  TeacherAssignment,
  TeacherAssignmentWithStudent,
  TeacherDetail,
  TeacherListItem,
  TeacherRecommendation,
  TeacherSkillRecord,
  TeacherType,
} from '@/types/academy';
import type { EmergencyContact, Guardian, GuardianRelationship, Paginated, UserStatus } from '@/types/user';
import { api } from './api';

type Data<T> = { data: T };

export interface GuardianInput {
  name: string;
  relationship: GuardianRelationship;
  phone: string;
  email?: string | null;
  consent?: { consentGiven: boolean; method: 'IN_PERSON' | 'PHONE' | 'WRITTEN' | 'DIGITAL' };
}

export interface ContactInput {
  id?: string;
  name: string;
  relationship: string;
  phone: string;
}

export interface LocationInput {
  area?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
}

export interface CreateStudentPayload extends LocationInput {
  fullName: string;
  phone: string;
  email?: string | null;
  emailVerified?: boolean;
  dateOfBirth: string;
  emergencyContacts: ContactInput[];
  guardians: GuardianInput[];
  skillIds: string[];
  existingUserId?: string;
}

export interface UpdateStudentPayload extends LocationInput {
  fullName?: string;
  phone?: string;
  email?: string | null;
  emailVerified?: boolean;
  dateOfBirth?: string;
}

export interface CreateTeacherPayload {
  fullName: string;
  phone: string;
  email?: string | null;
  emailVerified?: boolean;
  teacherType: TeacherType;
  qualification?: string | null;
  skillIds: string[];
  existingUserId?: string;
}

export type UpdateTeacherPayload = Partial<Omit<CreateTeacherPayload, 'skillIds' | 'existingUserId'>>;

export const skillsService = {
  async list(params: { status?: SkillStatus; search?: string } = {}) {
    return (await api.get<Data<Skill[]>>('/skills', { params })).data.data;
  },
  async create(input: { name: string; description?: string | null }) {
    return (await api.post<Data<Skill>>('/skills', input)).data.data;
  },
  async update(id: string, input: { name?: string; description?: string | null }) {
    return (await api.patch<Data<Skill>>(`/skills/${id}`, input)).data.data;
  },
  async setStatus(id: string, input: { status: SkillStatus; reason?: string }) {
    return (await api.patch<Data<Skill>>(`/skills/${id}/status`, input)).data.data;
  },
};

export const studentsService = {
  async list(params: { search?: string; status?: UserStatus; skillId?: string; page?: number; pageSize?: number }) {
    return (await api.get<Paginated<StudentListItem>>('/students', { params })).data;
  },
  async get(id: string) {
    return (await api.get<Data<StudentDetail>>(`/students/${id}`)).data.data;
  },
  async create(payload: CreateStudentPayload) {
    return (await api.post<Data<CreatedWithCredentials & { student: StudentDetail }>>('/students', payload)).data.data;
  },
  async update(id: string, payload: UpdateStudentPayload) {
    return (await api.patch<Data<StudentDetail>>(`/students/${id}`, payload)).data.data;
  },
  async setStatus(id: string, input: { status: UserStatus; reason: string }) {
    return (await api.patch<Data<StudentDetail>>(`/students/${id}/status`, input)).data.data;
  },
  async replaceEmergencyContacts(id: string, emergencyContacts: ContactInput[]) {
    return (await api.put<Data<EmergencyContact[]>>(`/students/${id}/emergency-contact`, { emergencyContacts })).data.data;
  },
  async listGuardians(id: string, includeInactive = false) {
    return (await api.get<Data<Guardian[]>>(`/students/${id}/guardians`, { params: { includeInactive } })).data.data;
  },
  async addGuardian(id: string, input: GuardianInput) {
    return (await api.post<Data<Guardian>>(`/students/${id}/guardians`, input)).data.data;
  },
  async updateGuardian(id: string, guardianId: string, input: Partial<GuardianInput>) {
    return (await api.patch<Data<Guardian>>(`/students/${id}/guardians/${guardianId}`, input)).data.data;
  },
  async deactivateGuardian(id: string, guardianId: string, reason: string) {
    return (await api.delete<Data<Guardian>>(`/students/${id}/guardians/${guardianId}`, { data: { reason } })).data.data;
  },
  async listDocuments(id: string) {
    return (await api.get<Data<IdentityDocument[]>>(`/students/${id}/documents`)).data.data;
  },
  async uploadDocument(id: string, documentType: IdentityDocumentType, file: File) {
    const form = new FormData();
    form.append('documentType', documentType);
    form.append('file', file);
    return (await api.post<Data<IdentityDocument>>(`/students/${id}/documents`, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data;
  },
  async downloadDocument(id: string, documentId: string) {
    return (await api.get<Blob>(`/students/${id}/documents/${documentId}/file`, { responseType: 'blob' })).data;
  },
  async revokeDocument(id: string, documentId: string, reason: string) {
    return (await api.post<Data<IdentityDocument>>(`/students/${id}/documents/${documentId}/revoke`, { reason })).data.data;
  },
  async uploadPhoto(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    await api.put(`/students/${id}/photo`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  async listEnrollments(id: string) {
    return (await api.get<Data<EnrollmentSummary[]>>(`/students/${id}/enrollments`)).data.data;
  },
  async addEnrollment(id: string, input: { skillId: string; enrolledAt?: string }) {
    return (await api.post<Data<EnrollmentDetail>>(`/students/${id}/enrollments`, input)).data.data;
  },
};

export const enrollmentsService = {
  async get(id: string) {
    return (await api.get<Data<EnrollmentDetail>>(`/enrollments/${id}`)).data.data;
  },
  async setStatus(id: string, input: { status: EnrollmentStatus; reason: string }) {
    return (await api.patch<Data<EnrollmentDetail>>(`/enrollments/${id}/status`, input)).data.data;
  },
  async listAssignments(id: string) {
    return (await api.get<Data<TeacherAssignment[]>>(`/enrollments/${id}/teacher-assignments`)).data.data;
  },
  async assign(id: string, input: { teacherProfileId: string; reason?: string; recommendationId?: string }) {
    return (await api.post<Data<TeacherAssignment>>(`/enrollments/${id}/teacher-assignments`, input)).data.data;
  },
  async endAssignment(id: string, assignmentId: string, reason?: string) {
    return (await api.post<Data<TeacherAssignment>>(`/enrollments/${id}/teacher-assignments/${assignmentId}/end`, { reason })).data.data;
  },
  async listRecommendations(id: string) {
    return (await api.get<Data<TeacherRecommendation[]>>(`/enrollments/${id}/recommendations`)).data.data;
  },
  async recommend(id: string, input: { teacherProfileId: string; reason?: string }) {
    return (await api.post<Data<TeacherRecommendation>>(`/enrollments/${id}/recommendations`, input)).data.data;
  },
  async dismissRecommendation(id: string, recommendationId: string, note?: string) {
    return (await api.post<Data<TeacherRecommendation>>(`/enrollments/${id}/recommendations/${recommendationId}/dismiss`, { note })).data.data;
  },
};

export const teachersService = {
  async list(params: { search?: string; skillId?: string; teacherType?: TeacherType; status?: UserStatus; page?: number; pageSize?: number }) {
    return (await api.get<Paginated<TeacherListItem>>('/teachers', { params })).data;
  },
  async get(id: string) {
    return (await api.get<Data<TeacherDetail>>(`/teachers/${id}`)).data.data;
  },
  async create(payload: CreateTeacherPayload) {
    return (await api.post<Data<CreatedWithCredentials & { teacher: TeacherDetail }>>('/teachers', payload)).data.data;
  },
  async update(id: string, payload: UpdateTeacherPayload) {
    return (await api.patch<Data<TeacherDetail>>(`/teachers/${id}`, payload)).data.data;
  },
  async setStatus(id: string, input: { status: UserStatus; reason: string }) {
    return (await api.patch<Data<TeacherDetail>>(`/teachers/${id}/status`, input)).data.data;
  },
  async listSkills(id: string) {
    return (await api.get<Data<TeacherSkillRecord[]>>(`/teachers/${id}/skills`)).data.data;
  },
  async addSkill(id: string, skillId: string) {
    return (await api.post<Data<TeacherSkillRecord>>(`/teachers/${id}/skills`, { skillId })).data.data;
  },
  async removeSkill(id: string, skillId: string) {
    return (await api.delete<Data<TeacherSkillRecord>>(`/teachers/${id}/skills/${skillId}`)).data.data;
  },
  async listAssignments(id: string, params: { status?: 'current' | 'ended' | 'all'; page?: number; pageSize?: number } = {}) {
    return (await api.get<Paginated<TeacherAssignmentWithStudent>>(`/teachers/${id}/assignments`, { params })).data;
  },
  async uploadPhoto(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    await api.put(`/teachers/${id}/photo`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
};

/** Same reset endpoint as Module 1, exposed here for the student/teacher detail pages. */
export async function resetUserPassword(userId: string) {
  return (await api.post<Data<{ temporaryPassword: string }>>(`/users/${userId}/reset-password`)).data.data;
}
