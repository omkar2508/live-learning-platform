import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { DetailList } from '@/pages/students/StudentTabs';
import { teachersService } from '@/services/academy.service';
import { demosService, type EvaluationInput } from '@/services/operations.service';
import { EVALUATION_STATUSES, type DemoSlotDetail, type EvaluationStatus } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { labelize } from '@/utils/format';
import { can } from '@/utils/permissions';
import { formatInZone } from '@/utils/time';
import { DemoSlotModal } from './DemoSlotModal';

/** Evaluation form for the conducting Main Teacher. Evaluations are final once submitted. */
function EvaluationModal({ slot, bookingId, leadName, onClose }: { slot: DemoSlotDetail; bookingId: string; leadName: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<EvaluationInput>({ evaluationStatus: 'SUITABLE', skillLevel: '', learningReadiness: '', performanceNotes: '', recommendation: '' });
  const subs = useQuery({
    queryKey: ['teachers', 'sub', slot.skill.id],
    queryFn: () => teachersService.list({ skillId: slot.skill.id, teacherType: 'SUB_TEACHER', status: 'ACTIVE', pageSize: 100 }),
  });
  const save = useMutation({
    mutationFn: () =>
      demosService.evaluate(bookingId, {
        ...form,
        ...(form.learningReadiness ? {} : { learningReadiness: undefined }),
        ...(form.recommendedSubTeacherProfileId ? {} : { recommendedSubTeacherProfileId: undefined, recommendationReason: undefined }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['demo-slots'] });
      onClose();
    },
  });
  const set = <K extends keyof EvaluationInput>(k: K, v: EvaluationInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Modal open onClose={onClose} title={`Evaluate ${leadName}`} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <Alert tone="info">Evaluations cannot be edited after submission. A recommended Sub-Teacher is a recommendation only — the administrator decides the assignment.</Alert>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Outcome" options={EVALUATION_STATUSES.map((s) => ({ value: s, label: labelize(s) }))} value={form.evaluationStatus} onChange={(e) => set('evaluationStatus', e.target.value as EvaluationStatus)} />
          <TextField label="Initial skill level" value={form.skillLevel} onChange={(e) => set('skillLevel', e.target.value)} />
        </div>
        <TextAreaField label="Learning readiness (optional)" value={form.learningReadiness ?? ''} onChange={(e) => set('learningReadiness', e.target.value)} />
        <TextAreaField label="Performance observations" value={form.performanceNotes} onChange={(e) => set('performanceNotes', e.target.value)} />
        <TextAreaField label="Recommendation" value={form.recommendation} onChange={(e) => set('recommendation', e.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Recommended Sub-Teacher (optional)"
            placeholder="No recommendation"
            options={(subs.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))}
            value={form.recommendedSubTeacherProfileId ?? ''}
            onChange={(e) => set('recommendedSubTeacherProfileId', e.target.value || undefined)}
          />
          {form.recommendedSubTeacherProfileId && (
            <TextField label="Why this teacher?" value={form.recommendationReason ?? ''} onChange={(e) => set('recommendationReason', e.target.value)} />
          )}
        </div>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={form.skillLevel.length < 2 || form.performanceNotes.length < 5 || form.recommendation.length < 3}>
            Submit evaluation
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EvaluationView({ bookingId }: { bookingId: string }) {
  const q = useQuery({ queryKey: ['demo-slots', 'evaluation', bookingId], queryFn: () => demosService.evaluation(bookingId) });
  if (!q.data) return null;
  const e = q.data;
  return (
    <div className="mt-2 rounded-md bg-slate-50 p-3 text-sm">
      <p className="font-medium">{labelize(e.evaluationStatus)} · Level: {e.skillLevel}</p>
      {e.learningReadiness && <p className="text-slate-600">Readiness: {e.learningReadiness}</p>}
      <p className="text-slate-600">{e.performanceNotes}</p>
      <p className="text-slate-600">Recommendation: {e.recommendation}</p>
      {e.recommendedSubTeacher && <p className="text-slate-600">Recommended teacher: {e.recommendedSubTeacher.fullName} — {e.recommendationReason}</p>}
      <p className="mt-1 text-xs text-slate-400">By {e.evaluatedBy.fullName}</p>
    </div>
  );
}

export function DemoSlotDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'demos:manage');
  const q = useQuery({ queryKey: ['demo-slots', 'detail', id], queryFn: () => demosService.slot(id) });
  const [editing, setEditing] = useState(false);
  const [statusTo, setStatusTo] = useState<'COMPLETED' | 'CANCELLED' | null>(null);
  const [evaluating, setEvaluating] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (q.isPending) return <LoadingState label="Loading demo…" />;
  if (q.isError) return <Card><ErrorState message={getErrorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const slot = q.data;
  const started = new Date(slot.scheduledStartAt) <= new Date();
  const isConductor = user?.teacherProfile?.id === slot.mainTeacher.teacherProfileId;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['demo-slots'] });

  const mark = async (bookingId: string, status: 'ATTENDED' | 'ABSENT') => {
    setError(null);
    try {
      await demosService.updateBooking(bookingId, { status });
      await refresh();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <>
      <Link to="/demos" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Demos</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{slot.skill.name} demo</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-slate-500">
            {formatInZone(slot.scheduledStartAt, slot.timezone, { dateStyle: 'full', timeStyle: 'short' })}
            <Badge tone={slot.status === 'SCHEDULED' ? 'brand' : slot.status === 'COMPLETED' ? 'success' : 'neutral'}>{labelize(slot.status)}</Badge>
          </p>
        </div>
        {canManage && slot.status === 'SCHEDULED' && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>
            {started && <Button variant="secondary" onClick={() => setStatusTo('COMPLETED')}>Mark completed</Button>}
            <Button variant="danger" onClick={() => setStatusTo('CANCELLED')}>Cancel slot</Button>
          </div>
        )}
      </div>
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Slot">
          <DetailList
            items={[
              ['Main Teacher', slot.mainTeacher.fullName],
              ['Mode', slot.mode === 'ONE_TO_ONE' ? 'One-to-one' : 'Group'],
              ['Duration', `${slot.durationMinutes} minutes`],
              ['Capacity', `${slot.booked} booked of ${slot.capacity} (${slot.available} free)`],
              ['Time zone', slot.timezone],
              ...(slot.cancelReason ? ([['Cancelled because', slot.cancelReason]] as [string, string][]) : []),
            ]}
          />
          {slot.notes && <p className="mt-3 text-sm text-slate-600">{slot.notes}</p>}
        </Card>
        <Card title="Bookings" className="lg:col-span-2" description={canManage ? 'Book leads from the lead page.' : undefined}>
          {slot.bookings.length === 0 ? (
            <EmptyState title="No bookings yet" />
          ) : (
            <ul className="space-y-3">
              {slot.bookings.map((b) => (
                <li key={b.id} className="rounded-lg p-3 ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      {canManage ? (
                        <Link to={`/leads/${b.lead.id}`} className="font-medium text-brand-700 hover:underline">{b.lead.fullName}</Link>
                      ) : (
                        <span className="font-medium text-slate-900">{b.lead.fullName}</span>
                      )}
                      <span className="ml-2 text-sm text-slate-500">{b.lead.phone}</span>
                    </div>
                    <Badge tone={b.status === 'ATTENDED' ? 'success' : b.status === 'BOOKED' ? 'brand' : 'neutral'}>{labelize(b.status)}</Badge>
                  </div>
                  {b.cancelReason && <p className="text-xs text-slate-500">Cancelled: {b.cancelReason}</p>}
                  {b.status === 'BOOKED' && started && slot.status !== 'CANCELLED' && (canManage || isConductor) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {isConductor && !b.evaluation && <Button className="px-3 py-1.5" onClick={() => setEvaluating({ id: b.id, name: b.lead.fullName })}>Evaluate</Button>}
                      <Button variant="secondary" className="px-3 py-1.5" onClick={() => mark(b.id, 'ATTENDED')}>Attended</Button>
                      <Button variant="ghost" className="px-3 py-1.5" onClick={() => mark(b.id, 'ABSENT')}>Absent</Button>
                    </div>
                  )}
                  {b.status === 'ATTENDED' && !b.evaluation && isConductor && (
                    <Button className="mt-2 px-3 py-1.5" onClick={() => setEvaluating({ id: b.id, name: b.lead.fullName })}>Evaluate</Button>
                  )}
                  {b.evaluation && <EvaluationView bookingId={b.id} />}
                  {!started && b.status === 'BOOKED' && <p className="mt-1 text-xs text-slate-400">Attendance and evaluation open when the demo starts.</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {canManage && editing && <DemoSlotModal slot={slot} open onClose={() => setEditing(false)} />}
      {evaluating && <EvaluationModal slot={slot} bookingId={evaluating.id} leadName={evaluating.name} onClose={() => setEvaluating(null)} />}
      <ConfirmDialog
        open={!!statusTo}
        title={statusTo === 'CANCELLED' ? 'Cancel demo slot' : 'Mark demo completed'}
        tone={statusTo === 'CANCELLED' ? 'danger' : 'primary'}
        confirmLabel={statusTo === 'CANCELLED' ? 'Cancel slot' : 'Mark completed'}
        reason={statusTo === 'CANCELLED' ? 'required' : 'optional'}
        message={statusTo === 'CANCELLED' ? 'Booked leads are cancelled (kept in history) and return to "Contacted" so they can be rebooked.' : 'The slot closes; pending evaluations can still be submitted.'}
        onClose={() => setStatusTo(null)}
        onConfirm={async (reason) => {
          await demosService.setSlotStatus(slot.id, { status: statusTo!, ...(reason ? { reason } : {}) });
          await refresh();
          await queryClient.invalidateQueries({ queryKey: ['leads'] });
        }}
      />
    </>
  );
}
