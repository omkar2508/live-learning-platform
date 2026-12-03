import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCheck, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { AttendanceBadge } from '@/pages/packages/financeUi';
import { attendanceService } from '@/services/finance.service';
import type { AttendanceRow, AttendanceStatus, ChargeOverride, DraftEntry, SessionAttendance } from '@/types/finance';
import { getErrorCode, getErrorMessage } from '@/utils/errors';
import { formatDateTime, labelize } from '@/utils/format';
import { formatInZone } from '@/utils/time';
import { CorrectionModal } from './CorrectionModal';

const MARKABLE: { status: AttendanceStatus; label: string; needsStart?: boolean }[] = [
  { status: 'ATTENDED', label: 'Attended', needsStart: true },
  { status: 'NO_SHOW', label: 'No show', needsStart: true },
  { status: 'STUDENT_CANCELLED', label: 'Student cancelled' },
  { status: 'TEACHER_CANCELLED', label: 'Teacher cancelled' },
];

type Draft = { status: AttendanceStatus; notes: string; notifiedAt: string; cancellationReason: string };

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function FinalizeModal({ data, onClose }: { data: SessionAttendance; onClose: () => void }) {
  const qc = useQueryClient();
  const [overrides, setOverrides] = useState<Record<string, { units: string; reason: string }>>({});
  const active: ChargeOverride[] = Object.entries(overrides)
    .filter(([, o]) => o.units !== '')
    .map(([attendanceId, o]) => ({ attendanceId, chargeUnits: Number(o.units), reason: o.reason.trim() }));
  const overridesValid = active.every((o) => o.reason.length >= 3 && Number.isInteger(o.chargeUnits) && o.chargeUnits >= 0);
  const preview = useQuery({
    queryKey: ['attendance', 'preview', data.session.id, overridesValid ? active : 'invalid'],
    queryFn: () => attendanceService.preview(data.session.id, active),
    enabled: overridesValid,
  });
  const finalize = useMutation({
    mutationFn: () => attendanceService.finalize(data.session.id, active),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['attendance'] }), qc.invalidateQueries({ queryKey: ['packages'] }), qc.invalidateQueries({ queryKey: ['sessions'] })]);
      onClose();
    },
  });
  const failures = getErrorCode(finalize.error) === 'FINALIZATION_FAILED' ? ((finalize.error as { response?: { data?: { error?: { details?: { studentName: string; message: string }[] } } } }).response?.data?.error?.details ?? []) : [];
  const p = preview.data;

  return (
    <Modal open onClose={onClose} title="Confirm finalization" size="lg">
      <div className="space-y-4">
        <Alert tone="warning">Finalizing consumes units from each student&apos;s package and marks the session completed. It is all-or-nothing and cannot be repeated — later changes require an Admin correction.</Alert>
        {finalize.isError && (
          <Alert tone="error" title={getErrorMessage(finalize.error)}>
            {failures.length > 0 && <ul className="list-disc pl-4">{failures.map((f, i) => <li key={i}>{f.studentName}: {f.message}</li>)}</ul>}
          </Alert>
        )}
        {!overridesValid && <Alert tone="info">Each override needs a whole number of units and a reason (3+ characters).</Alert>}
        {preview.isPending && overridesValid ? (
          <LoadingState label="Calculating charges…" />
        ) : preview.isError ? (
          <ErrorState message={getErrorMessage(preview.error)} />
        ) : p ? (
          <>
            {p.blockers.map((b) => <Alert key={b.code + b.message} tone="error">{b.message}</Alert>)}
            <div className="-mx-5 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500 uppercase">
                  <tr><th className="px-4 py-2">Student</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Policy</th><th className="px-4 py-2">Charge</th><th className="px-4 py-2">Override</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.rows.map((r) => (
                    <tr key={r.attendanceId} className={r.error ? 'bg-red-50' : ''}>
                      <td className="px-4 py-2">
                        <p className="font-medium text-slate-900">{r.studentName}</p>
                        {r.error ? <p className="text-xs text-red-700">{r.error.message}</p> : r.package && <p className="text-xs text-slate-500">{r.package.code} · {r.package.unitsRemainingAfter} left after</p>}
                      </td>
                      <td className="px-4 py-2"><AttendanceBadge status={r.status} />{r.cancellationTiming && <span className="ml-1 text-xs text-slate-500">({labelize(r.cancellationTiming)})</span>}</td>
                      <td className="px-4 py-2">{r.policyChargeUnits}</td>
                      <td className="px-4 py-2 font-semibold">{r.chargeUnits}</td>
                      <td className="px-4 py-2">
                        <div className="flex gap-1">
                          <input aria-label={`Override units for ${r.studentName}`} type="number" min={0} className="w-16 rounded border border-slate-300 px-2 py-1" value={overrides[r.attendanceId]?.units ?? ''} onChange={(e) => setOverrides((o) => ({ ...o, [r.attendanceId]: { units: e.target.value, reason: o[r.attendanceId]?.reason ?? '' } }))} />
                          {overrides[r.attendanceId]?.units ? (
                            <input aria-label={`Override reason for ${r.studentName}`} placeholder="Reason" className="w-40 rounded border border-slate-300 px-2 py-1" value={overrides[r.attendanceId]?.reason ?? ''} onChange={(e) => setOverrides((o) => ({ ...o, [r.attendanceId]: { units: o[r.attendanceId]?.units ?? '', reason: e.target.value } }))} />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-slate-600">Total units to consume: <span className="font-semibold">{p.totalUnits}</span>. Policy: cancellations ≥ {p.policy.cancellationNoticeHours}h ahead are {p.policy.chargeOnTimeCancellation ? 'charged' : 'free'}; late cancellations {p.policy.chargeLateCancellation ? 'charged' : 'free'}; no-shows {p.policy.chargeNoShow ? 'charged' : 'free'}.</p>
          </>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Back</Button>
          <Button onClick={() => finalize.mutate()} loading={finalize.isPending} disabled={!p?.canFinalize || !overridesValid}><Lock className="size-4" /> Finalize attendance</Button>
        </div>
      </div>
    </Modal>
  );
}

export function SessionAttendancePage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['attendance', 'session', id], queryFn: () => attendanceService.session(id) });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [finalizing, setFinalizing] = useState(false);
  const [correcting, setCorrecting] = useState<AttendanceRow | null>(null);
  const [saved, setSaved] = useState(false);

  const original = useMemo(() => new Map((query.data?.rows ?? []).map((r) => [r.enrollmentId, r])), [query.data]);
  const valueOf = (r: AttendanceRow): Draft => drafts[r.enrollmentId] ?? { status: r.status, notes: r.notes ?? '', notifiedAt: toLocalInput(r.notifiedAt), cancellationReason: r.cancellationReason ?? '' };
  const update = (r: AttendanceRow, patch: Partial<Draft>) => { setSaved(false); setDrafts((d) => ({ ...d, [r.enrollmentId]: { ...valueOf(r), ...patch } })); };

  const save = useMutation({
    mutationFn: () => {
      const entries: DraftEntry[] = Object.entries(drafts).map(([enrollmentId, d]) => {
        const o = original.get(enrollmentId);
        return {
          enrollmentId,
          status: d.status,
          notes: d.notes.trim() || null,
          ...(d.status === 'STUDENT_CANCELLED' ? { notifiedAt: d.notifiedAt ? new Date(d.notifiedAt).toISOString() : (o?.notifiedAt ?? null) } : {}),
          ...(d.status === 'STUDENT_CANCELLED' || d.status === 'TEACHER_CANCELLED' ? { cancellationReason: d.cancellationReason.trim() || null } : {}),
        };
      });
      return attendanceService.mark(id, entries);
    },
    onSuccess: (data) => { qc.setQueryData(['attendance', 'session', id], data); setDrafts({}); setSaved(true); },
  });
  const markAll = useMutation({
    mutationFn: () => attendanceService.markAll(id, 'ATTENDED'),
    onSuccess: (data) => { qc.setQueryData(['attendance', 'session', id], data); setDrafts({}); },
  });

  if (query.isPending) return <LoadingState label="Loading attendance…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  const s = data.session;
  const dirty = Object.keys(drafts).length > 0;
  const editable = data.canMark;
  const isAdmin = data.access === 'admin';
  const staff = data.access !== 'student';

  return (
    <>
      <Link to={`/sessions/${s.id}`} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Session</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Attendance · {s.batch.name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {formatInZone(s.scheduledStartAt, s.timezone)} ({s.timezone}) · {s.durationMinutes} min · {s.skill} · {labelize(s.sessionType)} · Teacher: {s.actualTeacher.fullName}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.finalized ? <Badge tone="success">Finalized {formatDateTime(s.attendanceFinalizedAt)}</Badge> : <Badge tone={s.status === 'SCHEDULED' ? 'warning' : 'neutral'}>{s.status === 'SCHEDULED' ? 'Draft' : labelize(s.status)}</Badge>}
          {editable && data.started && data.counts.UNMARKED > 0 && <Button variant="secondary" loading={markAll.isPending} onClick={() => markAll.mutate()}><CheckCheck className="size-4" /> Mark unmarked as attended</Button>}
          {editable && <Button variant="secondary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>Save draft</Button>}
          {data.canFinalize && <Button disabled={dirty} onClick={() => setFinalizing(true)}><Lock className="size-4" /> Review &amp; finalize</Button>}
        </div>
      </div>

      {(save.isError || markAll.isError) && <div className="mb-4"><Alert tone="error">{getErrorMessage(save.error ?? markAll.error)}</Alert></div>}
      {saved && <div className="mb-4"><Alert tone="success">Draft saved. No units are used until an Admin finalizes the session.</Alert></div>}
      {dirty && data.canFinalize && <div className="mb-4"><Alert tone="info">Save the draft before finalizing.</Alert></div>}
      {editable && !data.started && <div className="mb-4"><Alert tone="info">The class has not started: only cancellations can be recorded now.</Alert></div>}
      {s.status === 'CANCELLED' && <div className="mb-4"><Alert tone="info">This session was cancelled: everyone is recorded as teacher-cancelled with no units used.</Alert></div>}

      <Card title={`Roster (${data.rows.length})`} description={staff ? Object.entries(data.counts).filter(([, n]) => n > 0).map(([k, n]) => `${labelize(k)}: ${n}`).join(' · ') : undefined}>
        {data.rows.length === 0 ? (
          <EmptyState title="No students on this session" description="Students appear when they are members of the batch at the session start (or on the make-up roster)." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.rows.map((r) => {
              const v = valueOf(r);
              return (
                <li key={r.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-slate-900">{r.studentName} {r.studentCode && <span className="text-xs font-normal text-slate-400">{r.studentCode}</span>}</p>
                      {r.eligibility && !data.finalized && (
                        <p className={`text-xs ${r.eligibility.eligible ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {r.eligibility.eligible ? 'Eligible' : `Not eligible: ${r.eligibility.reason}`}
                          {r.eligibility.package && ` · ${r.eligibility.package.code}: ${r.eligibility.package.unitsRemaining} unit(s) left, expires ${r.eligibility.package.expiryDate ?? '—'}`}
                        </p>
                      )}
                      {data.finalized && (
                        <p className="text-xs text-slate-500">
                          Charged {r.chargeUnits ?? 0} unit(s){r.chargedPackage ? ` from ${r.chargedPackage.code}` : ''}{r.cancellationTiming ? ` · ${labelize(r.cancellationTiming)} cancellation` : ''}{r.overrideReason ? ` · Override: ${r.overrideReason}` : ''}{r.version > 0 ? ` · corrected ${r.version}×` : ''}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {editable ? (
                        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`Attendance for ${r.studentName}`}>
                          {MARKABLE.map((m) => (
                            <button
                              key={m.status}
                              type="button"
                              role="radio"
                              aria-checked={v.status === m.status}
                              disabled={m.needsStart && !data.started}
                              onClick={() => update(r, { status: m.status })}
                              className={`rounded-md px-2.5 py-1.5 text-xs font-medium ring-1 ring-inset disabled:cursor-not-allowed disabled:opacity-40 ${v.status === m.status ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'}`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <AttendanceBadge status={r.status} />
                      )}
                      {isAdmin && r.finalized && s.status !== 'CANCELLED' && <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setCorrecting(r)}>Correct</Button>}
                    </div>
                  </div>
                  {editable && (
                    <div className="mt-2 grid gap-2 md:grid-cols-3">
                      {v.status === 'STUDENT_CANCELLED' && (
                        <label className="text-xs text-slate-600">Notified at
                          <input type="datetime-local" className="mt-0.5 block w-full rounded border border-slate-300 px-2 py-1 text-sm" value={v.notifiedAt} onChange={(e) => update(r, { notifiedAt: e.target.value })} />
                        </label>
                      )}
                      {(v.status === 'STUDENT_CANCELLED' || v.status === 'TEACHER_CANCELLED') && (
                        <label className="text-xs text-slate-600">Cancellation reason
                          <input className="mt-0.5 block w-full rounded border border-slate-300 px-2 py-1 text-sm" value={v.cancellationReason} maxLength={500} onChange={(e) => update(r, { cancellationReason: e.target.value })} />
                        </label>
                      )}
                      <label className="text-xs text-slate-600">Internal note
                        <input className="mt-0.5 block w-full rounded border border-slate-300 px-2 py-1 text-sm" value={v.notes} maxLength={1000} onChange={(e) => update(r, { notes: e.target.value })} />
                      </label>
                    </div>
                  )}
                  {!editable && staff && r.notes && <p className="mt-1 text-xs text-slate-500">Note: {r.notes}</p>}
                  {r.cancellationReason && !editable && <p className="mt-1 text-xs text-slate-500">Reason: {r.cancellationReason}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {finalizing && <FinalizeModal data={data} onClose={() => setFinalizing(false)} />}
      {correcting && <CorrectionModal row={correcting} onClose={() => setCorrecting(null)} />}
    </>
  );
}
