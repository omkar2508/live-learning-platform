import type { User } from '@/types/user';
import { api } from './api';

export interface UpdateMyProfileInput {
  fullName?: string;
  email?: string | null;
  qualification?: string | null;
  area?: string | null;
  city?: string | null;
  state?: string | null;
  pinCode?: string | null;
}

export const profileService = {
  async getMe() {
    const { data } = await api.get<{ data: User }>('/profiles/me');
    return data.data;
  },
  async updateMe(input: UpdateMyProfileInput) {
    const { data } = await api.patch<{ data: User }>('/profiles/me', input);
    return data.data;
  },
};
