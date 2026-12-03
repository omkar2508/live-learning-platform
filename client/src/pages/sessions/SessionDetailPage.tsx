import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarCheck, CalendarPlus, Video } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { useQualifiedTeachers } from '@/pages/batches/BatchFormModal';
import { DetailList } from '@/pages/students/StudentTabs';
import { batchesService, sessionsService } from '@/services/operations.service';
import type { ClassSessionDetail, MeetingProvider } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { formatDateTime, labelize, todayIso } from '@/utils/format';
import { can } from '@/utils/permissions';
import { formatInZone } from '@/utils/time';
import { MakeUpModal } from './MakeUpModal';

function SubstituteModal({ session, onClose }: { session: ClassSessionDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const teachers = useQualifiedTeachers(session.skill.id);
  const subs = useQuery({ queryKey: ['batches', session.batch.id, 'substitutes'], queryFn: () => batchesService.substitutes(session.batch.id) });
  const preferred = new Set((subs.data ?? []).filter((s) => s.active).map((s) => s.teacherProfileId));
  const [teacherId, setTeacherId] = useState('');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => sessionsService.substitute(session.id, { teacherProfileId: teacherId, ...(reason ? { reason } : {}) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
  });
  const options = (teachers.data?.data ?? [])
    .filter((t) => t.id !== session.actualTeacher.teacherProfileId)
    .sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)))
    .map((t) => ({
      value: t.id,
      label: `${t.fullName}${t.id === session.primaryTeacher.teacherProfileId ? ' (primary teacher)' : preferred.has(t.id) ? ' (preferred substitute)' : ''}`,
    }));
  return (
    <Modal open onClose={onClose} title="Assign teacher for this session">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <SelectField label="Teacher" placeholder="Select…" hint="Any active teacher qualified for the skill; preferred substitutes are listed first." options={options} value={teacherId} onChange={(e) => setTeacherId(e.target.value)} />
        <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">Only this session changes. The batch&apos;s primary teacher and the originally scheduled teacher are preserved.</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={!teacherId}>Assign</Button>
        </div>
      </form>
    </Modal>
  );
}

function RescheduleModal({ session, onClose }: { session: ClassSessionDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [date, setDate] = useState('');
  const [time, setTime] = useState(session.localStartTime);
  const [duration, setDuration] = useState(session.durationMinutes as 60 | 120);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => sessionsService.reschedule(session.id, { date, startTime: time, timezone: session.timezone, durationMinutes: duration, reason }),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
      navigate(`/sessions/${r.session.id}`);
    },
  });
  return (
    <Modal open onClose={onClose} title="Reschedule session">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="New date" type="date" min={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
          <TextField label={`Start time (${session.timezone})`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          <SelectField label="Duration" options={[{ value: '60', label: '60 minutes' }, { value: '120', label: '120 minutes' }]} value={String(duration)} onChange={(e) => setDuration(Number(e.target.value) as 60 | 120)} />
        </div>
        <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Alert tone="info">The original session is kept (marked rescheduled) and linked to the new one. The recurring schedule is not changed.</Alert>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={!date || reason.trim().length < 3}>Reschedule</Button>
        </div>
      </form>
    </Modal>
  );
}

function MeetingModal({ session, onClose }: { session: ClassSessionDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<MeetingProvider>(session.meetingProvider ?? 'GOOGLE_MEET');
  const [url, setUrl] = useState(session.meetingUrl ?? '');
  const save = useMutation({
    mutationFn: (clear: boolean) => sessionsService.meeting(session.id, clear ? { meetingProvider: null, meetingUrl: null } : { meetingProvider: provider, meetingUrl: url.trim() }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title="Meeting link">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(false); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <SelectField label="Provider" options={[{ value: 'GOOGLE_MEET', label: 'Google Meet' }, { value: 'ZOOM', label: 'Zoom' }, { value: 'OTHER', label: 'Other' }]} value={provider} onChange={(e) => setProvider(e.target.value as MeetingProvider)} />
        <TextField label="Meeting URL (https)" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        <p className="text-xs text-slate-500">Students never see the link directly; they get it through Join Class, shortly before the class starts.</p>
        <div className="flex justify-between gap-3">
          {session.meetingUrl ? <Button variant="ghost" className="text-red-600" onClick={() => save.mutate(true)}>Remove link</Button> : <span />}
          <div className="flex gap-3">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={save.isPending} disabled={!url.startsWith('https://')}>Save</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function JoinButton({ sessionId, className = '' }: { sessionId: string; className?: string }) {
  const [error, setError] = useState<string | null>(null);
  const join = useMutation({
    mutationFn: () => sessionsService.join(sessionId),
    onSuccess: (r) => window.open(r.meetingUrl, '_blank', 'noopener,noreferrer'),
    onError: (err) => setError(getErrorMessage(err)),
  });
  return (
    <span className={className}>
      <Button onClick={() => { setError(null); join.mutate(); }} loading={join.isPending}><Video className="size-4" /> Join class</Button>
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </span>
  );
}

export function SessionDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'sessions:manage');
  const q = useQuery({ queryKey: ['sessions', 'detail', id], queryFn: () => sessionsService.get(id) });
  const [modal, setModal] = useState<'substitute' | 'reschedule' | 'meeting' | 'makeup' | 'cancel' | null>(null);
  const batch = useQuery({ queryKey: ['batches', 'detail', q.data?.batch.id], queryFn: () => batchesService.get(q.data!.batch.id), enabled: modal === 'makeup' && !!q.data });

  if (q.isPending) return <LoadingState label="Loading session…" />;
  if (q.isError) return <Card><ErrorState message={getErrorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const s = q.data;
  const scheduled = s.status === 'SCHEDULED';
  const upcoming = new Date(s.scheduledEndAt) > new Date();

  return (
    <>
      <Link to="/sessions" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Class sessions</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{s.batch.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            {formatInZone(s.scheduledStartAt, s.timezone, { dateStyle: 'full', timeStyle: 'short' })} · {s.durationMinutes} min
            <Badge tone={scheduled ? 'brand' : 'neutral'}>{labelize(s.status)}</Badge>
            {s.sessionType === 'MAKE_UP' && <Badge tone="warning">Make-up</Badge>}
            {s.isSubstituted && <Badge tone="danger">Substitute</Badge>}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {scheduled && upcoming && s.hasMeetingLink && <JoinButton sessionId={s.id} />}
          {s.status !== 'RESCHEDULED' && <Link to={`/sessions/${s.id}/attendance`}><Button variant="secondary"><CalendarCheck className="size-4" /> Attendance</Button></Link>}
          {canManage && scheduled && (
            <>
              <Button variant="secondary" onClick={() => setModal('meeting')}>Meeting link</Button>
              <Button variant="secondary" onClick={() => setModal('substitute')}>Assign substitute</Button>
              <Button variant="secondary" onClick={() => setModal('reschedule')}>Reschedule</Button>
              <Button variant="secondary" onClick={() => setModal('makeup')}><CalendarPlus className="size-4" /> Make-up</Button>
              <Button variant="danger" onClick={() => setModal('cancel')}>Cancel</Button>
            </>
          )}
        </div>
      </div>
      {s.access === 'substitute' && (
        <div className="mb-4"><Alert tone="info">You are covering this session. You can see its roster only; other student records are not shared with substitutes.</Alert></div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Session">
          <DetailList
            items={[
              ['Skill', s.skill.name],
              ['Primary teacher', s.primaryTeacher.fullName],
              ['Scheduled teacher', s.scheduledTeacher.fullName],
              ['Conducted by', s.actualTeacher.fullName],
              ['Time zone', s.timezone],
              ['Meeting', s.meetingUrl ? <a key="m" href={s.meetingUrl} target="_blank" rel="noreferrer" className="text-brand-700 underline">{labelize(s.meetingProvider ?? 'OTHER')}</a> : s.hasMeetingLink ? 'Available via Join' : 'Not added yet'],
              ...(s.statusReason ? ([[s.status === 'SCHEDULED' ? 'Note' : `${labelize(s.status)} because`, s.statusReason]] as [string, string][]) : []),
              ...(s.statusChangedBy ? ([['Changed by', `${s.statusChangedBy.fullName} · ${formatDateTime(s.statusChangedAt ?? null)}`]] as [string, string][]) : []),
            ]}
          />
          {s.related.length > 0 && (
            <div className="mt-4 space-y-1 text-sm">
              {s.related.map((r) => (
                <p key={r.id}>
                  {r.relation === 'original' ? 'Rescheduled from ' : 'Rescheduled to '}
                  <Link to={`/sessions/${r.id}`} className="text-brand-700 underline">{formatInZone(r.scheduledStartAt, r.timezone)}</Link> ({labelize(r.status)})
                </p>
              ))}
            </div>
          )}
        </Card>
        {s.roster && (
          <Card title={`Roster (${s.roster.length})`} description={s.sessionType === 'MAKE_UP' ? 'Explicit make-up roster' : 'Batch members at the session time'}>
            {s.roster.length === 0 ? (
              <p className="text-sm text-slate-500">No students.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {s.roster.map((r) => (
                  <li key={r.enrollmentId} className="flex items-center justify-between py-2">
                    {r.studentProfileId ? <Link to={`/students/${r.studentProfileId}`} className="text-brand-700 hover:underline">{r.studentName}</Link> : <span>{r.studentName}</span>}
                    <span className="text-slate-500">{r.phone ?? r.skill}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-400">Attendance is recorded in a later module.</p>
          </Card>
        )}
        {s.teacherHistory && (
          <Card title="Teacher changes">
            {s.teacherHistory.length === 0 ? (
              <p className="text-sm text-slate-500">No substitutions.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {s.teacherHistory.map((h) => (
                  <li key={h.id} className="text-slate-600">
                    {h.from.fullName} → <span className="font-medium">{h.to.fullName}</span>
                    <span className="block text-xs text-slate-400">{formatDateTime(h.createdAt)} by {h.changedBy.fullName}{h.reason ? ` · ${h.reason}` : ''}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        )}
      </div>
      {modal === 'substitute' && <SubstituteModal session={s} onClose={() => setModal(null)} />}
      {modal === 'reschedule' && <RescheduleModal session={s} onClose={() => setModal(null)} />}
      {modal === 'meeting' && <MeetingModal session={s} onClose={() => setModal(null)} />}
      {modal === 'makeup' && batch.data && <MakeUpModal batch={batch.data} originalSessionId={s.id} onClose={() => setModal(null)} />}
      <ConfirmDialog
        open={modal === 'cancel'}
        title="Cancel session"
        confirmLabel="Cancel session"
        reason="required"
        message="The session is kept as cancelled with your reason. Attendance and package rules are applied in a later module."
        onClose={() => setModal(null)}
        onConfirm={async (reason) => {
          await sessionsService.cancel(s.id, reason);
          await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        }}
      />
    </>
  );
}
