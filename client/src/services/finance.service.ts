import type {
  AdjustmentType,
  AttendanceDetail,
  AttendanceListItem,
  AttendanceStatus,
  AttendanceSummary,
  ChargeOverride,
  CorrectionInput,
  CorrectionResult,
  DraftEntry,
  Entitlement,
  FinalizationPreview,
  FinanceResult,
  LedgerEntry,
  Package,
  PackageDetail,
  PackageStatus,
  PackageSummary,
  Payment,
  PaymentListMeta,
  PaymentMethod,
  PendingSession,
  Receipt,
  ReceiptStatus,
  SessionAttendance,
  SettingKey,
} from '@/types/finance';
import type { Paginated } from '@/types/user';
import { api } from './api';

type Data<T> = { data: T };
const get = async <T>(url: string, params?: object) => (await api.get<Data<T>>(url, { params })).data.data;
const post = async <T>(url: string, body?: unknown) => (await api.post<Data<T>>(url, body ?? {})).data.data;
const put = async <T>(url: string, body?: unknown) => (await api.put<Data<T>>(url, body)).data.data;
const patch = async <T>(url: string, body?: unknown) => (await api.patch<Data<T>>(url, body)).data.data;
const list = async <T, M = Paginated<T>['meta']>(url: string, params?: object) => (await api.get<{ data: T[]; meta: M }>(url, { params })).data;

export interface PackageListParams {
  search?: string;
  status?: PackageStatus;
  skillId?: string;
  enrollmentId?: string;
  expiringWithinDays?: number;
  page?: number;
  pageSize?: number;
}

export interface CreatePackageInput {
  enrollmentId: string;
  amountDue: string;
  unitsTotal?: number;
  validityDays?: number;
  notes?: string;
}

export const packagesService = {
  list: (params: PackageListParams) => list<Package>('/packages', params),
  summary: () => get<PackageSummary>('/packages/summary'),
  get: (id: string) => get<PackageDetail>(`/packages/${id}`),
  create: (input: CreatePackageInput) => post<Package>('/packages', input),
  update: (id: string, input: Partial<Omit<CreatePackageInput, 'enrollmentId'>> & { reason?: string }) => patch<Package>(`/packages/${id}`, input),
  activate: (id: string, input: { startDate?: string; reason?: string }) => post<Package>(`/packages/${id}/activate`, input),
  cancel: (id: string, reason: string) => post<Package>(`/packages/${id}/cancel`, { reason }),
  extend: (id: string, input: { days?: number; newExpiryDate?: string; reason: string }) => post<Package>(`/packages/${id}/extend`, input),
  adjustUnits: (id: string, input: { unitsDelta: number; reason: string }) => post<Package>(`/packages/${id}/adjust-units`, input),
  ledger: (id: string) => get<LedgerEntry[]>(`/packages/${id}/ledger`),
  payments: (id: string) => get<Payment[]>(`/packages/${id}/payments`),
  /** Role-projected: Admin gets full packages, others get the entitlement only. */
  forEnrollment: (enrollmentId: string) => get<(Package | Entitlement)[]>(`/enrollments/${enrollmentId}/packages`),
};

export interface PaymentListParams {
  packageId?: string;
  method?: PaymentMethod;
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface RecordPaymentInput {
  packageId: string;
  amount: string;
  paymentMethod: PaymentMethod;
  methodDescription?: string;
  transactionReference?: string;
  paymentDate: string;
  notes?: string;
  issueReceipt?: boolean;
}

export const paymentsService = {
  list: (params: PaymentListParams) => list<Payment, PaymentListMeta>('/payments', params),
  get: (id: string) => get<Payment>(`/payments/${id}`),
  record: (input: RecordPaymentInput) => post<FinanceResult>('/payments', input),
  adjust: (id: string, input: { amount: string; adjustmentType: AdjustmentType; reason: string }) => post<FinanceResult>(`/payments/${id}/adjustments`, input),
  refund: (id: string, input: { amount: string; reason: string; refundDate: string; refundReference?: string }) => post<FinanceResult>(`/payments/${id}/refunds`, input),
  issueReceipt: (id: string, replacesReceiptId?: string) => post<Receipt>(`/payments/${id}/receipt`, replacesReceiptId ? { replacesReceiptId } : {}),
};

export const receiptsService = {
  list: (params: { status?: ReceiptStatus; search?: string; from?: string; to?: string; paymentId?: string; packageId?: string; page?: number; pageSize?: number }) => list<Receipt>('/receipts', params),
  get: (id: string) => get<Receipt>(`/receipts/${id}`),
  void: (id: string, reason: string) => post<Receipt>(`/receipts/${id}/void`, { reason }),
  /** Receipts are private: fetched with the bearer token as a blob. */
  pdf: async (id: string) => (await api.get<Blob>(`/receipts/${id}/pdf`, { responseType: 'blob' })).data,
};

export const settingsService = {
  get: <T>(key: SettingKey) => get<T>(`/settings/${key}`),
  update: <T>(key: SettingKey, value: Partial<T>, reason: string) => patch<T>(`/settings/${key}`, { value, reason }),
};

export const attendanceService = {
  session: (sessionId: string) => get<SessionAttendance>(`/class-sessions/${sessionId}/attendance`),
  mark: (sessionId: string, entries: DraftEntry[]) => put<SessionAttendance>(`/class-sessions/${sessionId}/attendance`, { entries }),
  markAll: (sessionId: string, status: AttendanceStatus) => post<SessionAttendance>(`/class-sessions/${sessionId}/attendance/mark-all`, { status }),
  preview: (sessionId: string, overrides: ChargeOverride[]) => post<FinalizationPreview>(`/class-sessions/${sessionId}/attendance/finalize/preview`, { overrides }),
  finalize: (sessionId: string, overrides: ChargeOverride[]) => post<SessionAttendance>(`/class-sessions/${sessionId}/attendance/finalize`, { overrides }),
  summary: () => get<AttendanceSummary>('/attendance/summary'),
  pending: (params: { overdueOnly?: boolean; page?: number; pageSize?: number }) => list<PendingSession>('/attendance/pending-sessions', params),
  list: (params: { status?: AttendanceStatus; finalized?: boolean; from?: string; to?: string; batchId?: string; studentProfileId?: string; page?: number; pageSize?: number }) =>
    list<AttendanceListItem>('/attendance', params),
  get: (id: string) => get<AttendanceDetail>(`/attendance/${id}`),
  correctionPreview: (id: string, input: CorrectionInput) => post<CorrectionResult>(`/attendance/${id}/corrections/preview`, input),
  correct: (id: string, input: CorrectionInput) => post<CorrectionResult>(`/attendance/${id}/corrections`, input),
  forStudent: (studentProfileId: string, params: { enrollmentId?: string; page?: number; pageSize?: number }) =>
    list<AttendanceListItem, Paginated<AttendanceListItem>['meta'] & { pageSummary: Partial<Record<AttendanceStatus, number>> }>(`/students/${studentProfileId}/attendance`, params),
};
