import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import type { User } from '@/types/user';

/**
 * The access token lives only in memory (never localStorage) to limit XSS exposure.
 * The refresh token is an HttpOnly cookie the browser sends to /api/v1/auth only.
 */
let accessToken: string | null = null;
let onSessionExpired: (() => void) | null = null;
let refreshInFlight: Promise<RefreshResult> | null = null;

export interface RefreshResult {
  accessToken: string;
  expiresIn: number;
  user: User;
}

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};

export const setSessionExpiredHandler = (handler: (() => void) | null) => {
  onSessionExpired = handler;
};

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15_000,
});

/** Single-flight refresh: concurrent 401s share one refresh request. */
export function refreshSession(): Promise<RefreshResult> {
  refreshInFlight ??= axios
    .post<{ data: RefreshResult }>('/api/v1/auth/refresh', null, { withCredentials: true })
    .then((res) => {
      setAccessToken(res.data.data.accessToken);
      return res.data.data;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

const NO_RETRY_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password'];

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    const isAuthPath = NO_RETRY_PATHS.some((p) => original?.url?.startsWith(p));

    if (error.response?.status === 401 && original && !original._retried && !isAuthPath) {
      original._retried = true;
      try {
        await refreshSession();
        return api(original);
      } catch {
        setAccessToken(null);
        onSessionExpired?.();
      }
    }
    return Promise.reject(error);
  },
);
