import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { GraduationCap, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { Avatar } from '@/components/Avatar';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { studentsService } from '@/services/academy.service';
import type { StudentListItem } from '@/types/academy';
import { USER_STATUSES, type UserStatus } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize, STATUS_TONE } from '@/utils/format';
import { can } from '@/utils/permissions';
import { CreateStudentModal } from './StudentFormModal';

export function StudentsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canManage = can(user, 'students:manage');
  const isSubTeacherOnly = !can(user, 'teachers:read');

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [skillId, setSkillId] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<StudentListItem | null>(null);
  const deferredSearch = useDeferredValue(search.trim());
  const skills = useSkills();

  const params = { search: deferredSearch || undefined, status: status || undefined, skillId: skillId || undefined, page, pageSize: 20 };
  const query = useQuery({
    queryKey: ['students', 'list', params],
    queryFn: () => studentsService.list(params),
    placeholderData: keepPreviousData,
  });

  const filterChanged = (fn: () => void) => {
    fn();
    setPage(1);
  };

  const rows = query.data?.data ?? [];
  // Sub-Teachers do not receive email/city; hide those columns instead of showing blanks.
  const showContactColumns = rows.some((r) => r.email !== undefined) || !isSubTeacherOnly;

  const columns: Column<StudentListItem>[] = [
    { key: 'code', header: 'Student ID', cell: (s) => <span className="font-mono text-xs text-slate-500">{s.code}</span> },
    {
      key: 'name',
      header: 'Student',
      cell: (s) => (
        <div className="flex items-center gap-3">
          <Avatar name={s.fullName} size="sm" photoUrl={s.hasProfilePhoto ? `/students/${s.id}/photo` : null} />
          <div>
            <p className="font-medium text-slate-900">{s.fullName}</p>
            {s.isMinor && <p className="text-xs text-slate-500">Minor</p>}
          </div>
        </div>
      ),
    },
    { key: 'phone', header: 'Phone', cell: (s) => <span className="whitespace-nowrap text-slate-600">{s.phone}</span> },
    ...(showContactColumns
      ? [{ key: 'email', header: 'Email', cell: (s: StudentListItem) => <span className="text-slate-600">{s.email || '—'}</span> }]
      : []),
    { key: 'dob', header: 'Date of birth', cell: (s) => <span className="whitespace-nowrap text-slate-600">{formatDate(s.dateOfBirth)}</span> },
    ...(showContactColumns ? [{ key: 'city', header: 'City', cell: (s: StudentListItem) => s.city || '—' }] : []),
    {
      key: 'skills',
      header: 'Enrolled skills',
      cell: (s) =>
        s.skills.length ? (
          <div className="flex flex-wrap gap-1">
            {s.skills.map((k) => (
              <Badge key={k.id} tone="brand">
                {k.name}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-slate-400">None</span>
        ),
    },
    { key: 'status', header: 'Status', cell: (s) => <Badge tone={STATUS_TONE[s.status]}>{labelize(s.status)}</Badge> },
    { key: 'created', header: 'Created', cell: (s) => <span className="whitespace-nowrap text-slate-500">{formatDate(s.createdAt)}</span> },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      cell: (s) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => navigate(`/students/${s.id}`)}>
            View
          </Button>
          {canManage && (
            <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setStatusTarget(s)}>
              {s.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const hasFilters = !!(deferredSearch || status || skillId);

  return (
    <>
      <PageHeader
        title={isSubTeacherOnly ? 'My students' : 'Students'}
        description={
          isSubTeacherOnly
            ? 'Students currently assigned to you.'
            : 'Search, review and manage student profiles and their skill enrollments.'
        }
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New student
            </Button>
          )
        }
      />

      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto]">
          <SearchInput value={search} onChange={(v) => filterChanged(() => setSearch(v))} placeholder="Search by name, phone or email" />
          <FilterSelect
            label="Filter by status"
            value={status}
            onChange={(v) => filterChanged(() => setStatus(v as UserStatus | ''))}
            options={[{ value: '', label: 'All statuses' }, ...USER_STATUSES.map((s) => ({ value: s, label: labelize(s) }))]}
          />
          <FilterSelect
            label="Filter by skill"
            value={skillId}
            onChange={(v) => filterChanged(() => setSkillId(v))}
            options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          />
        </div>

        {query.isPending ? (
          <LoadingState label="Loading students…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<GraduationCap className="size-6" />}
            title={hasFilters ? 'No students match your filters' : isSubTeacherOnly ? 'No students assigned yet' : 'No students yet'}
            description={
              hasFilters
                ? 'Try adjusting the search or filters.'
                : isSubTeacherOnly
                  ? 'Students appear here once an administrator assigns them to you.'
                  : canManage
                    ? 'Create the first student to get started.'
                    : undefined
            }
          />
        ) : (
          <>
            <DataTable columns={columns} rows={rows} rowKey={(s) => s.id} onRowClick={(s) => navigate(`/students/${s.id}`)} />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="student" onPageChange={setPage} />
          </>
        )}
      </Card>

      {canManage && <CreateStudentModal open={creating} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={!!statusTarget}
        title={statusTarget?.status === 'ACTIVE' ? 'Deactivate student' : 'Reactivate student'}
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        reason="required"
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        message={
          statusTarget?.status === 'ACTIVE' ? (
            <>
              <span className="font-medium text-slate-900">{statusTarget?.fullName}</span> will be signed out everywhere and will not be able
              to sign in. Enrollments and history are kept.
            </>
          ) : (
            <>
              <span className="font-medium text-slate-900">{statusTarget?.fullName}</span> will be able to sign in again.
            </>
          )
        }
        onClose={() => setStatusTarget(null)}
        onConfirm={async (reason) => {
          await studentsService.setStatus(statusTarget!.id, { status: statusTarget!.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason });
          await queryClient.invalidateQueries({ queryKey: ['students'] });
        }}
      />
    </>
  );
}
