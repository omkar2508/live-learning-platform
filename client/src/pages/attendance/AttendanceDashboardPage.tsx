import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarCheck, CheckCircle2, ClipboardList } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { StatCard } from '@/components/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { attendanceService } from '@/services/finance.service';
import type { PendingSession } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { labelize } from '@/utils/format';
import { can } from '@/utils/permissions';
import { formatInZone } from '@/utils/time';

export function AttendanceDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canFinalize = can(user, 'attendance:finalize');
  const [overdueOnly, setOverdueOnly] = useState('');
  const [page, setPage] = useState(1);
  const summary = useQuery({ queryKey: ['attendance', 'summary'], queryFn: attendanceService.summary });
  const params = { overdueOnly: overdueOnly === 'true' || undefined, page, pageSize: 20 };
  const pending = useQuery({ queryKey: ['attendance', 'pending', params], queryFn: () => attendanceService.pending(params), placeholderData: keepPreviousData });
  const s = summary.data;

  return (
    <>
      <PageHeader
        title="Attendance"
        description={canFinalize ? 'Sessions waiting for attendance to be marked and finalized. Units are only used when you finalize.' : 'Your sessions that still need attendance. An Admin finalizes them.'}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Awaiting finalization" icon={ClipboardList} value={s ? s.pendingSessions : '…'} />
        <StatCard label={`Overdue (> ${s?.overdueAfterHours ?? 24}h after class)`} icon={AlertTriangle} value={s ? s.overdueSessions : '…'} />
        <StatCard label="Finalized in the last 7 days" icon={CheckCircle2} value={s ? s.sessionsFinalizedLast7Days : '…'} />
        <StatCard
          label="Last 30 days (attended / no-show)"
          icon={CalendarCheck}
          value={s ? `${s.finalizedLast30DaysByStatus.ATTENDED} / ${s.finalizedLast30DaysByStatus.NO_SHOW}` : '…'}
        />
      </div>
      <Card title="Sessions awaiting attendance">
        <div className="mb-4 max-w-xs">
          <FilterSelect label="Show" value={overdueOnly} onChange={(v) => { setOverdueOnly(v); setPage(1); }} options={[{ value: '', label: 'All pending' }, { value: 'true', label: 'Overdue only' }]} />
        </div>
        {pending.isPending ? (
          <LoadingState label="Loading sessions…" />
        ) : pending.isError ? (
          <ErrorState message={getErrorMessage(pending.error)} onRetry={() => pending.refetch()} />
        ) : pending.data.data.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="size-6" />} title="All caught up" description="No started sessions are waiting for attendance." />
        ) : (
          <>
            <DataTable<PendingSession>
              rows={pending.data.data}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate(`/sessions/${r.id}/attendance`)}
              columns={[
                { key: 'when', header: 'Class', cell: (r) => <span className="whitespace-nowrap">{formatInZone(r.scheduledStartAt, r.timezone)}</span> },
                { key: 'batch', header: 'Batch', cell: (r) => <span className="font-medium text-slate-900">{r.batch.name}</span> },
                { key: 'type', header: 'Type', cell: (r) => labelize(r.sessionType) },
                { key: 'teacher', header: 'Teacher', cell: (r) => r.actualTeacher.fullName },
                { key: 'marked', header: 'Marked', cell: (r) => (r.records === 0 ? <span className="text-slate-400">roster not loaded</span> : `${r.records - r.unmarked} / ${r.records}`) },
                { key: 'state', header: '', cell: (r) => (r.overdue ? <Badge tone="danger">Overdue</Badge> : <Badge tone="warning">Pending</Badge>) },
              ]}
            />
            <Pagination page={page} totalPages={pending.data.meta.totalPages} total={pending.data.meta.total} noun="session" plural="sessions" onPageChange={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
