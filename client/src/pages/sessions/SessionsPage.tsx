import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarView, calendarRange, type CalendarViewMode } from '@/components/CalendarView';
import { PageHeader } from '@/components/PageHeader';
import { Card } from '@/components/ui/Card';
import { FilterSelect } from '@/components/ui/SearchInput';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { teachersService } from '@/services/academy.service';
import { batchesService, sessionsService } from '@/services/operations.service';
import type { ClassSession, SessionStatus, SessionType } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { can } from '@/utils/permissions';
import { rangeForKeys, SCHOOL_TIMEZONE, todayKey } from '@/utils/time';

export function sessionTone(s: ClassSession) {
  if (s.status === 'CANCELLED' || s.status === 'RESCHEDULED') return 'neutral' as const;
  if (s.sessionType === 'MAKE_UP') return 'warning' as const;
  if (s.isSubstituted) return 'danger' as const;
  return 'brand' as const;
}

/** Session calendar. Staff see their scope; students see only their own classes (API-scoped). */
export function SessionsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isStaff = can(user, 'teachers:read');
  const skills = useSkills();
  const batches = useQuery({ queryKey: ['batches', 'list', { pageSize: 100 }], queryFn: () => batchesService.list({ pageSize: 100 }) });
  const teachers = useQuery({ queryKey: ['teachers', 'all'], queryFn: () => teachersService.list({ pageSize: 100 }), enabled: isStaff });
  const [view, setView] = useState<CalendarViewMode>('week');
  const [anchor, setAnchor] = useState(todayKey());
  const [skillId, setSkillId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [status, setStatus] = useState<SessionStatus | ''>('');
  const [type, setType] = useState<SessionType | ''>('');
  const { fromKey, toKey } = calendarRange(view, anchor);
  const range = rangeForKeys(fromKey, toKey);

  const sessions = useQuery({
    queryKey: ['sessions', 'calendar', range, skillId, batchId, teacherId, status, type],
    queryFn: () =>
      sessionsService.list({
        ...range,
        pageSize: 500,
        ...(skillId ? { skillId } : {}),
        ...(batchId ? { batchId } : {}),
        ...(teacherId ? { teacherProfileId: teacherId } : {}),
        ...(status ? { status } : {}),
        ...(type ? { sessionType: type } : {}),
      }),
  });

  return (
    <>
      <PageHeader title="Class sessions" description="Materialized class sessions across batches. Open a session for its roster, teacher and meeting details." />
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-3 xl:grid-cols-5">
          <FilterSelect label="Skill" value={skillId} onChange={setSkillId} options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
          <FilterSelect label="Batch" value={batchId} onChange={setBatchId} options={[{ value: '', label: 'All batches' }, ...(batches.data?.data ?? []).map((b) => ({ value: b.id, label: b.name }))]} />
          {isStaff && <FilterSelect label="Teacher" value={teacherId} onChange={setTeacherId} options={[{ value: '', label: 'All teachers' }, ...(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))]} />}
          <FilterSelect
            label="Status"
            value={status}
            onChange={(v) => setStatus(v as SessionStatus | '')}
            options={[{ value: '', label: 'All statuses' }, { value: 'SCHEDULED', label: 'Scheduled' }, { value: 'CANCELLED', label: 'Cancelled' }, { value: 'RESCHEDULED', label: 'Rescheduled' }, { value: 'COMPLETED', label: 'Completed' }]}
          />
          <FilterSelect label="Type" value={type} onChange={(v) => setType(v as SessionType | '')} options={[{ value: '', label: 'All types' }, { value: 'REGULAR', label: 'Regular' }, { value: 'MAKE_UP', label: 'Make-up' }]} />
        </div>
        {sessions.isError ? (
          <ErrorState message={getErrorMessage(sessions.error)} onRetry={() => sessions.refetch()} />
        ) : (
          <>
            <CalendarView
              view={view}
              anchor={anchor}
              timezone={SCHOOL_TIMEZONE}
              onViewChange={setView}
              onAnchorChange={setAnchor}
              onSelect={(id) => navigate(`/sessions/${id}`)}
              events={(sessions.data?.data ?? []).map((s) => ({
                id: s.id,
                start: s.scheduledStartAt,
                end: s.scheduledEndAt,
                title: `${s.batch.name}${s.sessionType === 'MAKE_UP' ? ' (make-up)' : ''}`,
                subtitle: `${s.skill.name} · ${s.actualTeacher.fullName}${s.isSubstituted ? ' (sub)' : ''} · ${s.studentCount} student${s.studentCount === 1 ? '' : 's'}${s.status !== 'SCHEDULED' ? ` · ${s.status.toLowerCase()}` : ''}`,
                tone: sessionTone(s),
                muted: s.status === 'CANCELLED' || s.status === 'RESCHEDULED',
              }))}
            />
            {sessions.isPending && <LoadingState label="Loading sessions…" />}
            <p className="mt-4 flex flex-wrap gap-4 text-xs text-slate-500">
              <span><span className="mr-1 inline-block size-2 rounded-full bg-brand-600" /> Regular</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-red-500" /> Substitute teacher</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-amber-500" /> Make-up</span>
              <span><span className="mr-1 inline-block size-2 rounded-full bg-slate-400" /> Cancelled / rescheduled</span>
            </p>
          </>
        )}
      </Card>
    </>
  );
}
