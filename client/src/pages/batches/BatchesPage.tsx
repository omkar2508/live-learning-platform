import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Layers, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { teachersService } from '@/services/academy.service';
import { batchesService } from '@/services/operations.service';
import { BATCH_STATUSES, type Batch, type BatchStatus } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize } from '@/utils/format';
import { can } from '@/utils/permissions';
import { BatchFormModal } from './BatchFormModal';

export const BATCH_TONE: Record<BatchStatus, 'brand' | 'success' | 'neutral' | 'danger'> = { UPCOMING: 'brand', ACTIVE: 'success', COMPLETED: 'neutral', INACTIVE: 'danger' };

export function BatchesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canManage = can(user, 'batches:manage');
  const canSeeTeachers = can(user, 'teachers:read');
  const skills = useSkills();
  const teachers = useQuery({ queryKey: ['teachers', 'all-active'], queryFn: () => teachersService.list({ pageSize: 100 }), enabled: canSeeTeachers });
  const [search, setSearch] = useState('');
  const [skillId, setSkillId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [status, setStatus] = useState<BatchStatus | ''>('');
  const [sort, setSort] = useState('startDate:desc');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const deferred = useDeferredValue(search.trim());
  const [sortField, order] = sort.split(':') as [string, string];

  const params = { search: deferred || undefined, skillId: skillId || undefined, teacherProfileId: teacherId || undefined, status: status || undefined, sort: sortField, order, page, pageSize: 20 };
  const query = useQuery({ queryKey: ['batches', 'list', params], queryFn: () => batchesService.list(params), placeholderData: keepPreviousData });
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  return (
    <>
      <PageHeader
        title={canManage ? 'Batches' : 'My batches'}
        description="Long-running teaching groups with their schedules and class sessions."
        actions={canManage && <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New batch</Button>}
      />
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <SearchInput value={search} onChange={set(setSearch)} placeholder="Search batch name" />
          <FilterSelect label="Skill" value={skillId} onChange={set(setSkillId)} options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
          {canSeeTeachers && (
            <FilterSelect label="Primary teacher" value={teacherId} onChange={set(setTeacherId)} options={[{ value: '', label: 'All teachers' }, ...(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))]} />
          )}
          <FilterSelect label="Status" value={status} onChange={(v) => set(setStatus)(v as BatchStatus | '')} options={[{ value: '', label: 'All statuses' }, ...BATCH_STATUSES.map((s) => ({ value: s, label: labelize(s) }))]} />
          <FilterSelect
            label="Sort"
            value={sort}
            onChange={set(setSort)}
            options={[
              { value: 'startDate:desc', label: 'Start date (newest)' },
              { value: 'startDate:asc', label: 'Start date (oldest)' },
              { value: 'endDate:asc', label: 'Ending soonest' },
              { value: 'name:asc', label: 'Name A–Z' },
            ]}
          />
        </div>
        {query.isPending ? (
          <LoadingState label="Loading batches…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState icon={<Layers className="size-6" />} title="No batches found" description={canManage ? 'Create a batch to start scheduling classes.' : undefined} />
        ) : (
          <>
            <DataTable<Batch>
              rows={query.data.data}
              rowKey={(b) => b.id}
              onRowClick={(b) => navigate(`/batches/${b.id}`)}
              columns={[
                { key: 'name', header: 'Batch', cell: (b) => <span className="font-medium text-slate-900">{b.name}</span> },
                { key: 'skill', header: 'Skill', cell: (b) => b.skill.name },
                { key: 'teacher', header: 'Primary teacher', cell: (b) => b.primaryTeacher.fullName },
                { key: 'start', header: 'Start', cell: (b) => <span className="whitespace-nowrap">{formatDate(b.startDate)}</span> },
                { key: 'end', header: 'End', cell: (b) => <span className="whitespace-nowrap">{formatDate(b.endDate)}</span> },
                { key: 'students', header: 'Students', cell: (b) => b.activeMembers },
                { key: 'sessions', header: 'Upcoming sessions', cell: (b) => b.upcomingSessions },
                { key: 'status', header: 'Status', cell: (b) => <Badge tone={BATCH_TONE[b.status]}>{labelize(b.status)}</Badge> },
                { key: 'actions', header: 'Actions', className: 'text-right', cell: (b) => <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => navigate(`/batches/${b.id}`)}>View</Button> },
              ]}
            />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="batch" plural="batches" onPageChange={setPage} />
          </>
        )}
      </Card>
      {canManage && <BatchFormModal open={creating} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/batches/${id}`)} />}
    </>
  );
}
