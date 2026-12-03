import type { User } from '@/types/user';
import { api, setAccessToken } from './api';

interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  user: User;
}

export const authService = {
  async login(input: { phone: string; password: string; rememberMe: boolean }) {
    const { data } = await api.post<{ data: LoginResponse }>('/auth/login', input);
    setAccessToken(data.data.accessToken);
    return data.data.user;
  },

  async logout() {
    try {
      await api.post('/auth/logout');
    } finally {
      setAccessToken(null);
    }
  },

  async me() {
    const { data } = await api.get<{ data: { user: User } }>('/auth/me');
    return data.data.user;
  },

  async changePassword(input: { currentPassword: string; newPassword: string }) {
    const { data } = await api.post<{ data: { message: string; otherSessionsRevoked: number } }>(
      '/auth/change-password',
      input,
    );
    return data.data;
  },

  async forgotPassword(input: { phone: string }) {
    const { data } = await api.post<{ data: { message: string } }>('/auth/forgot-password', input);
    return data.data.message;
  },

  async resetPassword(input: { token: string; newPassword: string }) {
    const { data } = await api.post<{ data: { message: string } }>('/auth/reset-password', input);
    return data.data.message;
  },
};
