import type { GuardianRelationship, Paginated, Role, User, UserStatus } from '@/types/user';
import { api } from './api';

export interface ListUsersParams {
  search?: string;
  role?: Role;
  status?: UserStatus;
  page?: number;
  pageSize?: number;
}

export interface CreateUserPayload {
  fullName: string;
  phone: string;
  email?: string | null;
  emailVerified?: boolean;
  roles: Role[];
  teacherProfile?: { qualification?: string | null };
  studentProfile?: {
    dateOfBirth: string;
    guardians: {
      name: string;
      relationship: GuardianRelationship;
      phone: string;
      email?: string | null;
      consent?: { consentGiven: boolean; method: 'IN_PERSON' | 'PHONE' | 'WRITTEN' | 'DIGITAL' };
    }[];
    emergencyContacts: { name: string; relationship: string; phone: string }[];
  };
}

export const usersService = {
  async list(params: ListUsersParams) {
    const { data } = await api.get<Paginated<User>>('/users', { params });
    return data;
  },
  async get(id: string) {
    const { data } = await api.get<{ data: User }>(`/users/${id}`);
    return data.data;
  },
  async create(payload: CreateUserPayload) {
    const { data } = await api.post<{ data: { user: User; temporaryPassword: string } }>('/users', payload);
    return data.data;
  },
  async updateStatus(id: string, input: { status: UserStatus; reason: string }) {
    const { data } = await api.patch<{ data: User }>(`/users/${id}/status`, input);
    return data.data;
  },
  async resetPassword(id: string) {
    const { data } = await api.post<{ data: { temporaryPassword: string } }>(`/users/${id}/reset-password`);
    return data.data;
  },
};
