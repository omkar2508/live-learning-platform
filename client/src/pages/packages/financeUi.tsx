import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent, type ReactNode } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SearchInput } from '@/components/ui/SearchInput';
import { SelectField } from '@/components/ui/SelectField';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { studentsService } from '@/services/academy.service';
import { packagesService, paymentsService, receiptsService, settingsService } from '@/services/finance.service';
import {
  ADJUSTMENT_TYPES,
  PAYMENT_METHODS,
  type AdjustmentType,
  type AttendanceStatus,
  type FinancialState,
  type Package,
  type PackagePolicy,
  type PackageStatus,
  type Payment,
  type PaymentMethod,
} from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { labelize } from '@/utils/format';
import { dateKeyInZone, SCHOOL_TIMEZONE } from '@/utils/time';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

export const PACKAGE_TONE: Record<PackageStatus, Tone> = { PENDING: 'warning', ACTIVE: 'success', COMPLETED: 'neutral', EXPIRED: 'danger', CANCELLED: 'neutral' };
export const FINANCIAL_TONE: Record<FinancialState, Tone> = { UNPAID: 'danger', PARTIALLY_PAID: 'warning', PAID: 'success', OVERPAID: 'brand' };
export const ATTENDANCE_TONE: Record<AttendanceStatus, Tone> = { UNMARKED: 'neutral', ATTENDED: 'success', STUDENT_CANCELLED: 'warning', TEACHER_CANCELLED: 'brand', NO_SHOW: 'danger' };
export const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: 'Cash', UPI: 'UPI', BANK_TRANSFER: 'Bank transfer', OTHER: 'Other' };

export const schoolToday = () => dateKeyInZone(new Date(), SCHOOL_TIMEZONE);

/** "1500.00" → "₹1,500.00" (amounts are strings from the API; never floats in arithmetic). */
export function formatMoney(amount: string | null | undefined, currency = 'INR') {
  if (amount === null || amount === undefined) return '—';
  const n = Number(amount);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2 }).format(n);
}

export const PackageStatusBadge = ({ status }: { status: PackageStatus }) => <Badge tone={PACKAGE_TONE[status]}>{labelize(status)}</Badge>;
export const FinancialBadge = ({ state }: { state: FinancialState }) => <Badge tone={FINANCIAL_TONE[state]}>{labelize(state)}</Badge>;
export const AttendanceBadge = ({ status }: { status: AttendanceStatus }) => <Badge tone={ATTENDANCE_TONE[status]}>{status === 'NO_SHOW' ? 'No show' : labelize(status)}</Badge>;

const amountPattern = /^-?\d+(\.\d{1,2})?$/;
export const validAmount = (v: string, allowNegative = false) => amountPattern.test(v.trim()) && (allowNegative ? Number(v) !== 0 : Number(v) > 0);

/** Opens a receipt PDF fetched with the bearer token (receipts are never public URLs). */
export function ReceiptPdfButton({ receiptId, label = 'PDF', variant = 'ghost' }: { receiptId: string; label?: string; variant?: 'ghost' | 'secondary' }) {
  const [error, setError] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: () => receiptsService.pdf(receiptId),
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => setError(getErrorMessage(e)),
  });
  return (
    <span className="inline-flex flex-col items-end">
      <Button variant={variant} className="px-2.5 py-1.5" loading={open.isPending} onClick={(e) => { e.stopPropagation(); setError(null); open.mutate(); }}>
        <FileText className="size-4" /> {label}
      </Button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}

function FormModal({ title, open, onClose, onSubmit, error, busy, submitLabel, disabled, children, tone = 'primary' }: {
  title: string; open: boolean; onClose: () => void; onSubmit: () => void; error: unknown; busy: boolean; submitLabel: string; disabled?: boolean; children: ReactNode; tone?: 'primary' | 'danger';
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
        {error ? <Alert tone="error">{getErrorMessage(error)}</Alert> : null}
        {children}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant={tone} loading={busy} disabled={disabled}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

function useInvalidateFinance() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['packages'] }), qc.invalidateQueries({ queryKey: ['payments'] }), qc.invalidateQueries({ queryKey: ['receipts'] })]);
}

// ---------------------------------------------------------------------------
// Package modals
// ---------------------------------------------------------------------------

export function CreatePackageModal({ open, onClose, onCreated, enrollment }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; enrollment?: { id: string; label: string } }) {
  const invalidate = useInvalidateFinance();
  const policy = useQuery({ queryKey: ['settings', 'package-policy'], queryFn: () => settingsService.get<PackagePolicy>('package-policy'), enabled: open });
  const [search, setSearch] = useState('');
  const deferred = useDeferredValue(search.trim());
  const [studentId, setStudentId] = useState('');
  const [enrollmentId, setEnrollmentId] = useState(enrollment?.id ?? '');
  const [amountDue, setAmountDue] = useState('');
  const [units, setUnits] = useState('');
  const [validity, setValidity] = useState('');
  const [notes, setNotes] = useState('');
  const students = useQuery({ queryKey: ['students', 'picker', deferred], queryFn: () => studentsService.list({ search: deferred, pageSize: 10, status: 'ACTIVE' }), enabled: open && !enrollment && deferred.length >= 2 });
  const enrollments = useQuery({ queryKey: ['students', 'enrollments', studentId], queryFn: () => studentsService.listEnrollments(studentId), enabled: !!studentId });
  const save = useMutation({
    mutationFn: () =>
      packagesService.create({
        enrollmentId,
        amountDue: amountDue.trim(),
        ...(units ? { unitsTotal: Number(units) } : {}),
        ...(validity ? { validityDays: Number(validity) } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      }),
    onSuccess: async (pkg) => {
      await invalidate();
      onCreated(pkg.id);
    },
  });
  const p = policy.data;
  return (
    <FormModal title="New package" open={open} onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Create (pending)" disabled={!enrollmentId || !/^\d+(\.\d{1,2})?$/.test(amountDue.trim())}>
      {enrollment ? (
        <p className="text-sm text-slate-600">Enrollment: <span className="font-medium text-slate-900">{enrollment.label}</span></p>
      ) : (
        <>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setStudentId(''); setEnrollmentId(''); }} placeholder="Search student by name or phone" />
          {students.data && (
            <SelectField label="Student" placeholder="Select…" value={studentId} onChange={(e) => { setStudentId(e.target.value); setEnrollmentId(''); }} options={students.data.data.map((s) => ({ value: s.id, label: `${s.fullName} (${s.code})` }))} />
          )}
          {studentId && enrollments.data && (
            <SelectField
              label="Enrollment (skill)"
              placeholder="Select…"
              value={enrollmentId}
              onChange={(e) => setEnrollmentId(e.target.value)}
              options={enrollments.data.map((e) => ({ value: e.id, label: `${e.skill.name}${e.status !== 'ACTIVE' ? ' (inactive)' : ''}`, disabled: e.status !== 'ACTIVE' }))}
            />
          )}
        </>
      )}
      <TextField label="Amount due (INR)" inputMode="decimal" value={amountDue} onChange={(e) => setAmountDue(e.target.value)} placeholder="e.g. 4000" />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Units" type="number" min={1} value={units} onChange={(e) => setUnits(e.target.value)} placeholder={p ? String(p.defaultUnits) : ''} disabled={p ? !p.allowCustomUnits : false} hint="Blank = policy default" />
        <TextField label="Validity (days)" type="number" min={1} value={validity} onChange={(e) => setValidity(e.target.value)} placeholder={p ? String(p.defaultValidityDays) : ''} disabled={p ? !p.allowCustomValidity : false} hint="Blank = policy default" />
      </div>
      <TextAreaField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
      <p className="text-xs text-slate-500">The package starts as pending. Units are granted only when it is activated.</p>
    </FormModal>
  );
}

export function EditPackageModal({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const [amountDue, setAmountDue] = useState(pkg.amountDue);
  const [units, setUnits] = useState(String(pkg.unitsTotal));
  const [validity, setValidity] = useState(String(pkg.validityDays));
  const [notes, setNotes] = useState(pkg.notes ?? '');
  const save = useMutation({
    mutationFn: () => packagesService.update(pkg.id, { amountDue: amountDue.trim(), unitsTotal: Number(units), validityDays: Number(validity), notes: notes.trim() || undefined }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  return (
    <FormModal title="Edit pending package" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Save">
      <TextField label="Amount due (INR)" value={amountDue} onChange={(e) => setAmountDue(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Units" type="number" min={1} value={units} onChange={(e) => setUnits(e.target.value)} disabled={!pkg.policySnapshot.allowCustomUnits} />
        <TextField label="Validity (days)" type="number" min={1} value={validity} onChange={(e) => setValidity(e.target.value)} disabled={!pkg.policySnapshot.allowCustomValidity} />
      </div>
      <TextAreaField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
    </FormModal>
  );
}

export function ActivatePackageModal({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const [startDate, setStartDate] = useState(schoolToday());
  const [reason, setReason] = useState('');
  const fullyPaid = pkg.financial.state === 'PAID' || pkg.financial.state === 'OVERPAID';
  const save = useMutation({
    mutationFn: () => packagesService.activate(pkg.id, { startDate, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  const expiry = (() => {
    const d = new Date(`${startDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + pkg.validityDays - 1);
    return d.toISOString().slice(0, 10);
  })();
  return (
    <FormModal title="Activate package" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel={`Activate & grant ${pkg.unitsTotal} units`} disabled={!startDate || (!fullyPaid && reason.trim().length < 3)}>
      <TextField label="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} hint={`Valid through ${expiry} (inclusive, ${pkg.validityDays} days)`} />
      {!fullyPaid && (
        <>
          <Alert tone="warning">This package is {labelize(pkg.financial.state).toLowerCase()} — outstanding {formatMoney(pkg.financial.outstanding)}. Activation does not change the balance.</Alert>
          <TextAreaField label="Reason for activating without full payment" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </>
      )}
    </FormModal>
  );
}

export function ExtendPackageModal({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const [mode, setMode] = useState<'days' | 'date'>('days');
  const [days, setDays] = useState('7');
  const [date, setDate] = useState(pkg.expiryDate ?? '');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => packagesService.extend(pkg.id, { ...(mode === 'days' ? { days: Number(days) } : { newExpiryDate: date }), reason: reason.trim() }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  return (
    <FormModal title="Change expiry" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Save expiry" disabled={reason.trim().length < 3}>
      <p className="text-sm text-slate-600">Current expiry: <span className="font-medium">{pkg.expiryDate}</span>. Units and payments do not change. {pkg.status === 'EXPIRED' && 'An expired package becomes active again if the new date is today or later.'}</p>
      <SelectField label="Change by" value={mode} onChange={(e) => setMode(e.target.value as 'days' | 'date')} options={[{ value: 'days', label: 'Extend by days' }, { value: 'date', label: 'Set a new date' }]} />
      {mode === 'days' ? <TextField label="Days" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} /> : <TextField label="New expiry date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
      <TextAreaField label="Reason (recorded permanently)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
    </FormModal>
  );
}

export function AdjustUnitsModal({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const n = Number(delta);
  const save = useMutation({
    mutationFn: () => packagesService.adjustUnits(pkg.id, { unitsDelta: n, reason: reason.trim() }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  return (
    <FormModal title="Adjust units" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Record adjustment" disabled={!Number.isInteger(n) || n === 0 || reason.trim().length < 3}>
      <p className="text-sm text-slate-600">Remaining: <span className="font-medium">{pkg.unitsRemaining}</span> units. Adjustments are appended to the ledger and cannot be edited.</p>
      <TextField label="Units (+ adds, − removes)" type="number" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. 1 or -1" />
      <TextAreaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
    </FormModal>
  );
}

// ---------------------------------------------------------------------------
// Payment modals
// ---------------------------------------------------------------------------

export function RecordPaymentModal({ pkg, onClose }: { pkg: Package; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const outstanding = Number(pkg.financial.outstanding);
  const [amount, setAmount] = useState(outstanding > 0 ? pkg.financial.outstanding : '');
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(schoolToday());
  const [notes, setNotes] = useState('');
  const [issueReceipt, setIssueReceipt] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      paymentsService.record({
        packageId: pkg.id,
        amount: amount.trim(),
        paymentMethod: method,
        ...(method === 'OTHER' ? { methodDescription: description.trim() } : {}),
        ...(reference.trim() ? { transactionReference: reference.trim() } : {}),
        paymentDate: date,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        issueReceipt,
      }),
    onSuccess: async (r) => {
      await invalidate();
      setDone(r.receiptNumber ? `Payment recorded. Receipt ${r.receiptNumber} issued.` : 'Payment recorded.');
    },
  });
  if (done) {
    return (
      <Modal open onClose={onClose} title="Payment recorded">
        <div className="space-y-4">
          <Alert tone="success">{done}</Alert>
          <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </div>
      </Modal>
    );
  }
  return (
    <FormModal title={`Record payment · ${pkg.code}`} open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Record payment" disabled={!validAmount(amount) || !date || (method === 'OTHER' && !description.trim())}>
      <p className="text-sm text-slate-600">Outstanding: <span className="font-medium">{formatMoney(pkg.financial.outstanding)}</span>. Payments are permanent; mistakes are fixed with an adjustment.</p>
      <TextField label="Amount (INR)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} />
        <TextField label="Payment date" type="date" max={schoolToday()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {method === 'OTHER' && <TextField label="Describe the method" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={100} />}
      <TextField label="Transaction reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
      <TextAreaField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={issueReceipt} onChange={(e) => setIssueReceipt(e.target.checked)} className="size-4 rounded border-slate-300" /> Issue a receipt now
      </label>
    </FormModal>
  );
}

export function AdjustPaymentModal({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<AdjustmentType>('CORRECTION');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => paymentsService.adjust(payment.id, { amount: amount.trim(), adjustmentType: type, reason: reason.trim() }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  return (
    <FormModal title="Adjust payment" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel="Record adjustment" disabled={!validAmount(amount, true) || reason.trim().length < 3}>
      <p className="text-sm text-slate-600">Payment of {formatMoney(payment.amount)} on {payment.paymentDate}. A positive amount credits the student; a negative amount reduces what was paid. The original payment is never changed.</p>
      <TextField label="Signed amount (INR)" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. -200 or 150" />
      <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value as AdjustmentType)} options={ADJUSTMENT_TYPES.map((t) => ({ value: t, label: labelize(t) }))} />
      <TextAreaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
    </FormModal>
  );
}

export function RefundModal({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const invalidate = useInvalidateFinance();
  const refundable = payment.adjustments.reduce((acc, a) => acc + Math.round(Number(a.amount) * 100), Math.round(Number(payment.amount) * 100));
  const refundableText = (refundable / 100).toFixed(2);
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(schoolToday());
  const [reference, setReference] = useState('');
  const save = useMutation({
    mutationFn: () => paymentsService.refund(payment.id, { amount: refundableText, reason: reason.trim(), refundDate: date, ...(reference.trim() ? { refundReference: reference.trim() } : {}) }),
    onSuccess: async () => { await invalidate(); onClose(); },
  });
  return (
    <FormModal title="Full refund" tone="danger" open onClose={onClose} onSubmit={() => save.mutate()} error={save.error} busy={save.isPending} submitLabel={`Refund ${formatMoney(refundableText)}`} disabled={reason.trim().length < 3 || !date}>
      <Alert tone="warning">V1 supports full refunds only ({formatMoney(refundableText)}). A refund never restores or removes units — adjust units separately if needed. It cannot be undone.</Alert>
      <TextField label="Refund date" type="date" max={schoolToday()} value={date} onChange={(e) => setDate(e.target.value)} />
      <TextField label="Refund reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
      <TextAreaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
    </FormModal>
  );
}
