import { isAxiosError } from 'axios';

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: { path: string; message: string }[] };
}

export function getErrorCode(error: unknown): string | undefined {
  return isAxiosError<ApiErrorBody>(error) ? error.response?.data?.error?.code : undefined;
}

/** Human-readable message for any API or network error. */
export function getErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isAxiosError<ApiErrorBody>(error)) {
    if (!error.response) return 'Unable to reach the server. Check your connection and try again.';
    const body = error.response.data?.error;
    const firstDetail = body?.details?.[0]?.message;
    if (body?.code === 'VALIDATION_ERROR' && firstDetail) return firstDetail;
    return body?.message ?? fallback;
  }
  return error instanceof Error ? error.message : fallback;
}
