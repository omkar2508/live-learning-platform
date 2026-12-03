import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { MakeUpModal } from '@/pages/sessions/MakeUpModal';
import { DetailList } from '@/pages/students/StudentTabs';
import { studentsService } from '@/services/academy.service';
import { batchesService, sessionsService, type ScheduleInput } from '@/services/operations.service';
import { BATCH_TRANSITIONS, type BatchDetail, type BatchSchedule, type BatchStatus, type Membership } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime, labelize, todayIso } from '@/utils/format';
import { can } from '@/utils/permissions';
import { formatInZone, weekdayLabel } from '@/utils/time';
import { BATCH_TONE } from './BatchesPage';
import { BatchFormModal, ScheduleRow, useQualifiedTeachers } from './BatchFormModal';

const scheduleText = (s: Pick<BatchSchedule, 'dayOfWeek' | 'startTime' | 'durationMinutes' | 'timezone'>) =>
  `${weekdayLabel(s.dayOfWeek)} ${s.startTime} · ${s.durationMinutes} min · ${s.timezone}`;

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

function AddMemberModal({ batch, open, onClose }: { batch: BatchDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [studentId, setStudentId] = useState('');
  const [reason, setReason] = useState('');
  const students = useQuery({
    queryKey: ['students', 'list', { skillId: batch.skill.id, status: 'ACTIVE', pageSize: 100 }],
    queryFn: () => studentsService.list({ skillId: batch.skill.id, status: 'ACTIVE', pageSize: 100 }),
    enabled: open,
  });
  const enrollments = useQuery({ queryKey: ['students', 'enrollments', studentId], queryFn: () => studentsService.listEnrollments(studentId), enabled: !!studentId });
  const enrollment = enrollments.data?.find((e) => e.skill.id === batch.skill.id && e.status === 'ACTIVE');
  const add = useMutation({
    mutationFn: () => batchesService.addMember(batch.id, { enrollmentId: enrollment!.id, ...(reason ? { reason } : {}) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['batches'] });
      setStudentId('');
      setReason('');
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={() => { add.reset(); onClose(); }} title="Add student to batch">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        {add.isError && <Alert tone="error">{getErrorMessage(add.error)}</Alert>}
        <SelectField
          label={`Student with an active ${batch.skill.name} enrollment`}
          placeholder="Select…"
          options={(students.data?.data ?? []).map((s) => ({ value: s.id, label: `${s.fullName} · ${s.phone}` }))}
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
        />
        {studentId && enrollments.isSuccess && !enrollment && <Alert tone="warning">This student has no active {batch.skill.name} enrollment.</Alert>}
        <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">A student can be in only one batch per enrollment. Use “Move” to transfer between batches.</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={add.isPending} disabled={!enrollment}>Add to batch</Button>
        </div>
      </form>
    </Modal>
  );
}

function MoveMemberModal({ membership, batch, onClose }: { membership: Membership; batch: BatchDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const batches = useQuery({
    queryKey: ['batches', 'for-skill', batch.skill.id],
    queryFn: async () => (await batchesService.list({ skillId: batch.skill.id, pageSize: 100 })).data.filter((b) => (b.status === 'ACTIVE' || b.status === 'UPCOMING') && b.id !== batch.id),
  });
  const move = useMutation({
    mutationFn: () => batchesService.moveMember(membership.id, { batchId: target, reason }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['batches'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={`Move ${membership.student.fullName}`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); move.mutate(); }}>
        {move.isError && <Alert tone="error">{getErrorMessage(move.error)}</Alert>}
        <SelectField label="Target batch" placeholder="Select…" options={(batches.data ?? []).map((b) => ({ value: b.id, label: `${b.name} · ${b.primaryTeacher.fullName}` }))} value={target} onChange={(e) => setTarget(e.target.value)} />
        <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Alert tone="info">The current membership is closed and kept in history; a new membership starts in the target batch.</Alert>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={move.isPending} disabled={!target || reason.trim().length < 3}>Move student</Button>
        </div>
      </form>
    </Modal>
  );
}

function StudentsTab({ batch }: { batch: BatchDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'batches:manage');
  const [show, setShow] = useState<'active' | 'all'>('active');
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<Membership | null>(null);
  const [closing, setClosing] = useState<Membership | null>(null);
  const members = useQuery({ queryKey: ['batches', batch.id, 'members', show], queryFn: () => batchesService.members(batch.id, show) });
  const accepting = batch.status === 'ACTIVE' || batch.status === 'UPCOMING';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {batch.view === 'full' ? (
          <div className="inline-flex rounded-lg ring-1 ring-slate-300">
            {(['active', 'all'] as const).map((v) => (
              <button key={v} onClick={() => setShow(v)} className={`px-3 py-1.5 text-sm first:rounded-l-lg last:rounded-r-lg ${show === v ? 'bg-brand-700 text-white' : 'bg-white text-slate-600'}`}>
                {v === 'active' ? 'Current students' : 'Including previous'}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        {canManage && accepting && <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add student</Button>}
      </div>
      {members.isPending ? (
        <LoadingState />
      ) : members.isError ? (
        <ErrorState message={getErrorMessage(members.error)} onRetry={() => members.refetch()} />
      ) : members.data.length === 0 ? (
        <EmptyState title="No students in this batch" />
      ) : (
        <DataTable<Membership>
          rows={members.data}
          rowKey={(m) => m.id}
          columns={[
            {
              key: 'student',
              header: 'Student',
              cell: (m) =>
                batch.view === 'full' ? <Link to={`/students/${m.student.id}`} className="font-medium text-brand-700 hover:underline">{m.student.fullName}</Link> : m.student.fullName,
            },
            ...(batch.view === 'full' ? [{ key: 'phone', header: 'Phone', cell: (m: Membership) => m.student.phone ?? '—' }] : []),
            { key: 'since', header: 'From', cell: (m) => formatDate(m.startAt) },
            { key: 'until', header: 'Until', cell: (m) => (m.isOpen ? <Badge tone="success">Current</Badge> : formatDate(m.endAt)) },
            { key: 'note', header: 'Notes', cell: (m) => <span className="text-slate-500">{m.endReason ?? m.reason ?? '—'}</span> },
            ...(canManage
              ? [{
                  key: 'actions',
                  header: 'Actions',
                  className: 'text-right',
                  cell: (m: Membership) =>
                    m.isOpen && (
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" className="px-2.5 py-1" onClick={() => setMoving(m)}>Move</Button>
                        <Button variant="ghost" className="px-2.5 py-1 text-red-600" onClick={() => setClosing(m)}>Remove</Button>
                      </div>
                    ),
                }]
              : []),
          ]}
        />
      )}
      {adding && <AddMemberModal batch={batch} open onClose={() => setAdding(false)} />}
      {moving && <MoveMemberModal membership={moving} batch={batch} onClose={() => setMoving(null)} />}
      <ConfirmDialog
        open={!!closing}
        title="Remove from batch"
        confirmLabel="Remove"
        reason="required"
        message={<>{closing?.student.fullName} leaves this batch. The membership is kept in history; the enrollment stays active.</>}
        onClose={() => setClosing(null)}
        onConfirm={async (reason) => {
          await batchesService.closeMember(closing!.id, reason);
          await queryClient.invalidateQueries({ queryKey: ['batches'] });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Teachers (primary + preferred substitutes)
// ---------------------------------------------------------------------------

function TeachersTab({ batch }: { batch: BatchDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'batches:manage') && batch.status !== 'COMPLETED';
  const [teacherId, setTeacherId] = useState('');
  const [removing, setRemoving] = useState<{ id: string; fullName: string } | null>(null);
  const subs = useQuery({ queryKey: ['batches', batch.id, 'substitutes'], queryFn: () => batchesService.substitutes(batch.id) });
  const qualified = useQualifiedTeachers(batch.skill.id, canManage);
  const activeIds = new Set((subs.data ?? []).filter((s) => s.active).map((s) => s.teacherProfileId));
  const add = useMutation({
    mutationFn: () => batchesService.addSubstitute(batch.id, teacherId),
    onSuccess: async () => {
      setTeacherId('');
      await queryClient.invalidateQueries({ queryKey: ['batches'] });
    },
  });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <p className="mb-2 text-sm font-semibold text-slate-700">Primary teacher</p>
        <div className="rounded-lg p-4 ring-1 ring-slate-200">
          <p className="font-medium text-slate-900">{batch.primaryTeacher.fullName}</p>
          <p className="text-sm text-slate-500">Conducts every session unless a substitute is assigned to a specific session.</p>
        </div>
      </div>
      <div className="space-y-3">
        <p className="text-sm font-semibold text-slate-700">Preferred substitutes</p>
        {add.isError && <Alert tone="error">{getErrorMessage(add.error)}</Alert>}
        {canManage && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
            <select aria-label="Add substitute" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Add a qualified teacher…</option>
              {(qualified.data?.data ?? []).filter((t) => t.id !== batch.primaryTeacher.teacherProfileId && !activeIds.has(t.id)).map((t) => (
                <option key={t.id} value={t.id}>{t.fullName}</option>
              ))}
            </select>
            <Button type="submit" loading={add.isPending} disabled={!teacherId}>Add</Button>
          </form>
        )}
        {(subs.data ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No preferred substitutes.</p>
        ) : (
          <ul className="space-y-2">
            {subs.data!.map((s) => (
              <li key={s.id} className={`flex items-center justify-between rounded-lg p-3 text-sm ring-1 ring-slate-200 ${s.active ? '' : 'opacity-60'}`}>
                <span>
                  <span className="font-medium">{s.fullName}</span>{' '}
                  <span className="text-slate-500">{s.active ? `since ${formatDate(s.addedAt)}` : `removed ${formatDate(s.removedAt)}`}</span>
                </span>
                {canManage && s.active && <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => setRemoving(s)}>Remove</Button>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500">Preferred substitutes are suggestions for cover. The teacher who actually conducts a session is set on the session itself.</p>
      </div>
      <ConfirmDialog
        open={!!removing}
        title="Remove preferred substitute"
        confirmLabel="Remove"
        message={<>{removing?.fullName} is removed from the preferred list (kept in history). Sessions already assigned to them are unchanged.</>}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await batchesService.removeSubstitute(batch.id, removing!.id);
          await queryClient.invalidateQueries({ queryKey: ['batches'] });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

function ScheduleModal({ batch, schedule, onClose }: { batch: BatchDetail; schedule?: BatchSchedule; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<ScheduleInput>(
    schedule ? { dayOfWeek: schedule.dayOfWeek, startTime: schedule.startTime, durationMinutes: schedule.durationMinutes, timezone: schedule.timezone } : { dayOfWeek: 6, startTime: '10:00', durationMinutes: 60 },
  );
  const [effectiveFrom, setEffectiveFrom] = useState(todayIso() < batch.startDate ? batch.startDate : todayIso());
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: async () =>
      schedule
        ? batchesService.changeSchedule(schedule.id, { ...value, effectiveFrom, ...(reason ? { reason } : {}) })
        : batchesService.addSchedule(batch.id, { ...value, effectiveFrom }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['batches'] });
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={schedule ? 'Change schedule' : 'Add weekly schedule'} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <ScheduleRow value={value} onChange={setValue} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Takes effect from" type="date" min={todayIso()} max={batch.endDate} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          {schedule && <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />}
        </div>
        {schedule && (
          <Alert tone="warning">
            The current version ({scheduleText(schedule)}) ends the day before. Its scheduled sessions from that date are cancelled with a visible reason — nothing already held is rewritten — and new sessions are generated.
          </Alert>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{schedule ? 'Apply change' : 'Add schedule'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ScheduleTab({ batch }: { batch: BatchDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'batches:manage') && (batch.status === 'ACTIVE' || batch.status === 'UPCOMING');
  const [editing, setEditing] = useState<BatchSchedule | 'new' | null>(null);
  const [ending, setEnding] = useState<BatchSchedule | null>(null);
  const schedules = useQuery({ queryKey: ['batches', batch.id, 'schedules'], queryFn: () => batchesService.schedules(batch.id) });
  const active = (schedules.data ?? []).filter((s) => s.status === 'ACTIVE');
  const ended = (schedules.data ?? []).filter((s) => s.status === 'ENDED');
  return (
    <div className="space-y-5">
      {canManage && <div className="flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add schedule</Button></div>}
      <div>
        <p className="mb-2 text-sm font-semibold text-slate-700">Active schedules</p>
        {active.length === 0 ? (
          <p className="text-sm text-slate-500">No active weekly schedule. Only manually created sessions will occur.</p>
        ) : (
          <ul className="space-y-2">
            {active.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm ring-1 ring-slate-200">
                <span><span className="font-medium">{scheduleText(s)}</span> <span className="text-slate-500">from {formatDate(s.effectiveFrom)}</span></span>
                {canManage && (
                  <span className="flex gap-1">
                    <Button variant="ghost" className="px-2.5 py-1" onClick={() => setEditing(s)}>Change</Button>
                    <Button variant="ghost" className="px-2.5 py-1 text-red-600" onClick={() => setEnding(s)}>End</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {ended.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-700">Previous versions</p>
          <ul className="space-y-1 text-sm text-slate-500">
            {ended.map((s) => (
              <li key={s.id}>
                {scheduleText(s)} · {formatDate(s.effectiveFrom)} – {formatDate(s.effectiveUntil)}
                {s.endReason && ` · ${s.endReason}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {editing && <ScheduleModal batch={batch} {...(editing === 'new' ? {} : { schedule: editing })} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!ending}
        title="End schedule"
        confirmLabel="End schedule"
        reason="required"
        message="The schedule stops after today. Its future scheduled sessions are cancelled (kept, with this reason)."
        onClose={() => setEnding(null)}
        onConfirm={async (reason) => {
          await batchesService.endSchedule(ending!.id, { reason });
          await queryClient.invalidateQueries({ queryKey: ['batches'] });
          await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sessions + history
// ---------------------------------------------------------------------------

function SessionsTab({ batch, statusFilter }: { batch: BatchDetail; statusFilter?: 'history' }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canManage = can(user, 'sessions:manage') && (batch.status === 'ACTIVE' || batch.status === 'UPCOMING');
  const [makeUp, setMakeUp] = useState(false);
  const history = statusFilter === 'history';
  const DAY = 86_400_000;
  // History: the last 60 days plus the next 39 (the API allows at most 100 days per query).
  const range = history
    ? { from: new Date(Date.now() - 60 * DAY).toISOString(), to: new Date(Date.now() + 39 * DAY).toISOString() }
    : { from: new Date().toISOString(), to: new Date(Date.now() + 60 * DAY).toISOString() };
  const sessions = useQuery({ queryKey: ['sessions', 'batch', batch.id, statusFilter ?? 'upcoming'], queryFn: () => sessionsService.list({ ...range, batchId: batch.id, pageSize: 500 }) });
  const generate = useMutation({
    mutationFn: () => batchesService.generateSessions(batch.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
  });
  const rows = (sessions.data?.data ?? []).filter((s) => (history ? s.status !== 'SCHEDULED' : true));

  return (
    <div className="space-y-4">
      {!history && canManage && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" loading={generate.isPending} onClick={() => generate.mutate()}><RefreshCw className="size-4" /> Extend sessions now</Button>
          <Button onClick={() => setMakeUp(true)}><CalendarPlus className="size-4" /> Make-up session</Button>
        </div>
      )}
      {generate.isSuccess && <Alert tone="success">{generate.data.sessionsGenerated} new session(s) generated.</Alert>}
      {sessions.isPending ? (
        <LoadingState />
      ) : sessions.isError ? (
        <ErrorState message={getErrorMessage(sessions.error)} onRetry={() => sessions.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title={history ? 'No cancelled or rescheduled sessions' : 'No upcoming sessions in the next 60 days'} />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(s) => s.id}
          onRowClick={(s) => navigate(`/sessions/${s.id}`)}
          columns={[
            { key: 'when', header: 'When', cell: (s) => <span className="whitespace-nowrap">{formatInZone(s.scheduledStartAt, s.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span> },
            { key: 'type', header: 'Type', cell: (s) => (s.sessionType === 'MAKE_UP' ? <Badge tone="warning">Make-up</Badge> : 'Regular') },
            { key: 'teacher', header: 'Teacher', cell: (s) => <span>{s.actualTeacher.fullName}{s.isSubstituted && <Badge tone="warning">Substitute</Badge>}</span> },
            { key: 'students', header: 'Students', cell: (s) => s.studentCount },
            { key: 'status', header: 'Status', cell: (s) => <Badge tone={s.status === 'SCHEDULED' ? 'brand' : 'neutral'}>{labelize(s.status)}</Badge> },
            ...(history ? [{ key: 'reason', header: 'Reason', cell: (s: { statusReason: string | null }) => <span className="text-slate-500">{s.statusReason ?? '—'}</span> }] : []),
          ]}
        />
      )}
      {makeUp && <MakeUpModal batch={batch} onClose={() => setMakeUp(false)} />}
    </div>
  );
}

export function BatchDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'batches:manage');
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);
  const [statusTo, setStatusTo] = useState<BatchStatus | null>(null);
  const q = useQuery({ queryKey: ['batches', 'detail', id], queryFn: () => batchesService.get(id) });
  if (q.isPending) return <LoadingState label="Loading batch…" />;
  if (q.isError) return <Card><ErrorState message={getErrorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const batch = q.data;
  const isMember = batch.view === 'member';
  const tabs = [
    { id: 'overview', label: 'Overview' },
    ...(isMember ? [] : [{ id: 'students', label: `Students (${batch.activeMembers})` }]),
    { id: 'teachers', label: 'Teachers' },
    { id: 'schedule', label: 'Schedule' },
    { id: 'sessions', label: 'Class sessions' },
    ...(batch.view === 'full' ? [{ id: 'history', label: 'History' }] : []),
  ];

  return (
    <>
      <Link to="/batches" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Batches</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{batch.name}</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-slate-500">
            {batch.skill.name} · {formatDate(batch.startDate)} – {formatDate(batch.endDate)}
            <Badge tone={BATCH_TONE[batch.status]}>{labelize(batch.status)}</Badge>
          </p>
        </div>
        {canManage && batch.status !== 'COMPLETED' && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>
            {BATCH_TRANSITIONS[batch.status].map((s) => (
              <Button key={s} variant={s === 'INACTIVE' || s === 'COMPLETED' ? 'danger' : 'secondary'} onClick={() => setStatusTo(s)}>
                {s === 'COMPLETED' ? 'Complete batch' : s === 'INACTIVE' ? 'Deactivate' : `Mark ${labelize(s).toLowerCase()}`}
              </Button>
            ))}
          </div>
        )}
      </div>
      <Card>
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        <TabPanel id="overview" active={tab}>
          <DetailList
            items={[
              ['Skill', batch.skill.name],
              ['Primary teacher', batch.primaryTeacher.fullName],
              ['Dates', `${formatDate(batch.startDate)} – ${formatDate(batch.endDate)}`],
              ['Current students', String(batch.activeMembers)],
              ['Upcoming sessions', String(batch.upcomingSessions)],
              ['Created', formatDateTime(batch.createdAt)],
            ]}
          />
          {batch.description && <p className="mt-3 text-sm text-slate-600">{batch.description}</p>}
          {batch.status === 'COMPLETED' && <div className="mt-4"><Alert tone="info">This batch is completed and read-only. Continue teaching in a new batch; students are not moved automatically.</Alert></div>}
        </TabPanel>
        <TabPanel id="students" active={tab}><StudentsTab batch={batch} /></TabPanel>
        <TabPanel id="teachers" active={tab}><TeachersTab batch={batch} /></TabPanel>
        <TabPanel id="schedule" active={tab}><ScheduleTab batch={batch} /></TabPanel>
        <TabPanel id="sessions" active={tab}><SessionsTab batch={batch} /></TabPanel>
        <TabPanel id="history" active={tab}>
          <div className="space-y-6">
            <p className="text-sm text-slate-500">Previous members are under Students → “Including previous”; earlier schedule versions under Schedule. Cancelled and rescheduled sessions:</p>
            <SessionsTab batch={batch} statusFilter="history" />
          </div>
        </TabPanel>
      </Card>
      {editing && <BatchFormModal batch={batch} open onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={!!statusTo}
        title={statusTo === 'COMPLETED' ? 'Complete batch' : statusTo === 'INACTIVE' ? 'Deactivate batch' : 'Change batch status'}
        tone={statusTo === 'COMPLETED' || statusTo === 'INACTIVE' ? 'danger' : 'primary'}
        confirmLabel="Confirm"
        reason="required"
        message={
          statusTo === 'COMPLETED'
            ? 'Completed is final: schedules end, future sessions are cancelled and memberships close (history kept). Students are not moved automatically.'
            : statusTo === 'INACTIVE'
              ? 'Schedules end and future sessions are cancelled (kept). Members stay, but the batch accepts no new students.'
              : 'The batch status changes; add a schedule if sessions should resume.'
        }
        onClose={() => setStatusTo(null)}
        onConfirm={async (reason) => {
          await batchesService.setStatus(batch.id, { status: statusTo!, reason });
          await queryClient.invalidateQueries({ queryKey: ['batches'] });
          await queryClient.invalidateQueries({ queryKey: ['sessions'] });
        }}
      />
    </>
  );
}
