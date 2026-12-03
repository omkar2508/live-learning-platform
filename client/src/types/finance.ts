/** Module 6 (packages, payments, receipts) and Module 7 (attendance) API types. Money is a string ("1500.00"). */

export const PACKAGE_STATUSES = ['PENDING', 'ACTIVE', 'COMPLETED', 'EXPIRED', 'CANCELLED'] as const;
export type PackageStatus = (typeof PACKAGE_STATUSES)[number];

export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const ADJUSTMENT_TYPES = ['CORRECTION', 'WAIVER', 'OTHER'] as const;
export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

export type FinancialState = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';

export interface Financial {
  currency: string;
  amountDue: string;
  totalPaid: string;
  totalAdjustments: string;
  totalRefunded: string;
  netPaid: string;
  outstanding: string;
  state: FinancialState;
  needsReview: boolean;
}

/** What students/teachers see: units and validity only. */
export interface Entitlement {
  id: string;
  code: string;
  enrollmentId?: string;
  skill?: { id: string; name: string };
  unitsTotal?: number;
  validityDays?: number;
  unitsGranted?: number;
  unitsConsumed?: number;
  unitsRemaining: number;
  status: PackageStatus;
  startDate?: string | null;
  expiryDate: string | null;
}

export interface Package extends Entitlement {
  enrollmentId: string;
  skill: { id: string; name: string };
  unitsTotal: number;
  validityDays: number;
  unitsGranted: number;
  unitsConsumed: number;
  startDate: string | null;
  activatedAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  cancelledAt: string | null;
  student: { id: string; code: string; fullName: string; phone: string };
  enrollmentStatus: string;
  currency: string;
  amountDue: string;
  financial: Financial;
  activationReason: string | null;
  cancelReason: string | null;
  notes: string | null;
  policySnapshot: { defaultUnits: number; defaultValidityDays: number; unitsByDuration: Record<string, number>; allowCustomUnits: boolean; allowCustomValidity: boolean };
  createdAt: string;
}

type Actor = { userId: string | null; fullName: string };

export interface PackageDetail extends Package {
  createdBy: Actor;
  activatedBy: Actor | null;
  cancelledBy: Actor | null;
  expiryHistory: { id: string; previousExpiryDate: string; newExpiryDate: string; changeType: 'EXTEND_DAYS' | 'SET_DATE'; daysExtended: number | null; reason: string; changedBy: Actor; createdAt: string }[];
}

export interface PackageSummary {
  byStatus: Record<PackageStatus, number>;
  expiringWithin7Days: number;
  openPackagesWithOutstanding: number;
  totalOutstandingOnOpenPackages: string;
  currency: string;
}

export type LedgerEntryType = 'GRANT' | 'CONSUMPTION' | 'REVERSAL' | 'ADJUSTMENT';

export interface LedgerEntry {
  id: string;
  entryType: LedgerEntryType;
  unitsDelta: number;
  balanceAfter: number;
  reason: string;
  referenceEntryId: string | null;
  attendanceId: string | null;
  session: { id: string; scheduledStartAt: string; timezone: string; durationMinutes: number; batch: string } | null;
  createdBy: Actor;
  createdAt: string;
}

export interface Payment {
  id: string;
  package: { id: string; code: string; status: PackageStatus };
  student: { id: string; code: string; fullName: string };
  skill: string;
  amount: string;
  currency: string;
  paymentMethod: PaymentMethod;
  methodDescription: string | null;
  transactionReference: string | null;
  paymentDate: string;
  notes: string | null;
  recordedBy: Actor;
  createdAt: string;
  adjustments: { id: string; amount: string; adjustmentType: AdjustmentType; reason: string; createdBy: Actor; createdAt: string }[];
  refund: { id: string; amount: string; refundReference: string | null; reason: string; refundDate: string; createdBy: Actor; createdAt: string } | null;
  receipts: { id: string; receiptNumber: string; status: ReceiptStatus; issuedAt: string }[];
}

export interface PaymentListMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalsByMethod: Partial<Record<PaymentMethod, string>>;
  totalAmount: string;
}

export interface FinanceResult {
  financial: Financial;
  paymentId?: string;
  receiptId?: string | null;
  receiptNumber?: string | null;
}

export type ReceiptStatus = 'ISSUED' | 'VOIDED';

export interface Receipt {
  id: string;
  receiptNumber: string;
  paymentId: string;
  packageId: string;
  issueDate: string;
  issuedAt: string;
  amount: string;
  currency: string;
  paymentMethod: PaymentMethod;
  studentName: string;
  studentCode: string;
  skill: string;
  status: ReceiptStatus;
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: Actor | null;
  replacesReceiptId: string | null;
  createdBy: Actor;
  snapshot: {
    receiptNumber: string;
    issueDate: string;
    business: { name: string; address?: string | null; phone?: string | null; email?: string | null; taxId?: string | null; receiptFooter?: string | null };
    student: { code: string; fullName: string; phone: string };
    skill: string;
    package: { code: string; unitsTotal: number; validityDays: number; startDate: string | null; expiryDate: string | null; amountDue: string };
    payment: { amount: string; paymentMethod: PaymentMethod; methodDescription: string | null; transactionReference: string | null; paymentDate: string };
    balance: { netPaid: string; outstanding: string; state: FinancialState };
    replacesReceiptNumber: string | null;
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface PackagePolicy {
  defaultUnits: number;
  defaultValidityDays: number;
  allowCustomUnits: boolean;
  allowCustomValidity: boolean;
  unitsByDuration: Record<'60' | '120', number>;
}
export interface AttendancePolicy {
  cancellationNoticeHours: number;
  chargeOnTimeCancellation: boolean;
  chargeLateCancellation: boolean;
  chargeNoShow: boolean;
}
export interface BusinessProfile {
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxId?: string | null;
  receiptFooter?: string | null;
}
export type SettingKey = 'package-policy' | 'attendance-policy' | 'business-profile';

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export const ATTENDANCE_STATUSES = ['UNMARKED', 'ATTENDED', 'STUDENT_CANCELLED', 'TEACHER_CANCELLED', 'NO_SHOW'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface AttendanceRow {
  id: string;
  enrollmentId: string;
  studentName: string;
  studentProfileId?: string;
  studentCode?: string;
  status: AttendanceStatus;
  notifiedAt: string | null;
  cancellationReason: string | null;
  notes?: string | null;
  markedBy?: Actor | null;
  markedAt?: string | null;
  finalized: boolean;
  finalizedAt: string | null;
  cancellationTiming: 'ON_TIME' | 'LATE' | null;
  chargeUnits: number | null;
  version: number;
  policyChargeUnits?: number | null;
  overrideReason?: string | null;
  chargedPackage?: { id: string; code: string } | null;
  finalizedBy?: Actor | null;
  eligibility?: { eligible: boolean; reason: string | null; package?: { id: string; code: string; unitsRemaining: number; expiryDate: string | null } | null };
}

export interface AttendanceSessionSummary {
  id: string;
  batch: { id: string; name: string };
  skill: string;
  sessionType: 'REGULAR' | 'MAKE_UP';
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'RESCHEDULED';
  scheduledStartAt: string;
  scheduledEndAt: string;
  localDate: string;
  localStartTime: string;
  timezone: string;
  durationMinutes: number;
  actualTeacher: { teacherProfileId: string; fullName: string };
  attendanceFinalizedAt: string | null;
}

export interface SessionAttendance {
  session: AttendanceSessionSummary;
  access: 'admin' | 'full' | 'teacher' | 'substitute' | 'student';
  finalized: boolean;
  canMark: boolean;
  canFinalize: boolean;
  started: boolean;
  counts: Record<AttendanceStatus, number>;
  rows: AttendanceRow[];
}

export interface FinalizationPreview {
  session: AttendanceSessionSummary;
  canFinalize: boolean;
  blockers: { code: string; message: string }[];
  policy: AttendancePolicy;
  totalUnits: number;
  rows: {
    attendanceId: string;
    enrollmentId: string;
    studentName: string;
    status: AttendanceStatus;
    cancellationTiming: 'ON_TIME' | 'LATE' | null;
    policyChargeUnits: number;
    chargeUnits: number;
    overridden: boolean;
    overrideReason: string | null;
    package: { id: string; code: string; unitsRemainingAfter: number | null } | null;
    error: { code: string; message: string } | null;
  }[];
}

export interface DraftEntry {
  enrollmentId: string;
  status: AttendanceStatus;
  notifiedAt?: string | null;
  cancellationReason?: string | null;
  notes?: string | null;
}

export interface ChargeOverride {
  attendanceId: string;
  chargeUnits: number;
  reason: string;
}

export interface CorrectionInput {
  status: AttendanceStatus;
  notifiedAt?: string | null;
  chargeUnits?: number;
  reason: string;
}

export interface CorrectionResult {
  attendanceId: string;
  correctionId: string;
  previous: { status: AttendanceStatus; chargeUnits: number; packageId: string | null };
  next: { status: AttendanceStatus; chargeUnits: number; packageId: string | null; cancellationTiming: 'ON_TIME' | 'LATE' | null; policyChargeUnits: number };
  ledger: { reversalUnits: number; replacementUnits: number };
  packageEffects: { packageId: string; effect: string }[];
}

export interface AttendanceListItem extends AttendanceRow {
  session: { id: string; scheduledStartAt: string; timezone: string; durationMinutes: number; status: string; batch: string; skill: string };
}

export interface AttendanceDetail extends AttendanceListItem {
  corrections?: {
    id: string;
    previousStatus: AttendanceStatus;
    newStatus: AttendanceStatus;
    previousChargeUnits: number;
    newChargeUnits: number;
    previousPackage: { id: string; code: string } | null;
    newPackage: { id: string; code: string } | null;
    reason: string;
    correctedBy: Actor;
    createdAt: string;
  }[];
  ledger?: { id: string; packageId: string; packageCode: string; entryType: LedgerEntryType; unitsDelta: number; reason: string; createdAt: string }[];
}

export interface PendingSession extends AttendanceSessionSummary {
  overdue: boolean;
  records: number;
  unmarked: number;
}

export interface AttendanceSummary {
  pendingSessions: number;
  overdueSessions: number;
  overdueAfterHours: number;
  sessionsFinalizedLast7Days: number;
  finalizedLast30DaysByStatus: Record<AttendanceStatus, number>;
}
