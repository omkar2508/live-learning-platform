import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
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
import { resetUserPassword, teachersService } from '@/services/academy.service';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import type { TeacherListItem, TeacherType } from '@/types/academy';
import { USER_STATUSES, type UserStatus } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize, STATUS_TONE } from '@/utils/format';
import { can } from '@/utils/permissions';
import { TeacherFormModal } from './TeacherFormModal';

export function TeachersPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canManage = can(user, 'teachers:manage');
  const skills = useSkills();

  const [search, setSearch] = useState('');
  const [skillId, setSkillId] = useState('');
  const [teacherType, setTeacherType] = useState<TeacherType | ''>('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<TeacherListItem | null>(null);
  const [resetTarget, setResetTarget] = useState<TeacherListItem | null>(null);
  const [tempPassword, setTempPassword] = useState<{ name: string; password: string } | null>(null);
  const deferredSearch = useDeferredValue(search.trim());

  const params = {
    search: deferredSearch || undefined,
    skillId: skillId || undefined,
    teacherType: teacherType || undefined,
    status: status || undefined,
    page,
    pageSize: 20,
  };
  const query = useQuery({ queryKey: ['teachers', 'list', params], queryFn: () => teachersService.list(params), placeholderData: keepPreviousData });

  const changed = (fn: () => void) => {
    fn();
    setPage(1);
  };

  const columns: Column<TeacherListItem>[] = [
    { key: 'code', header: 'Teacher ID', cell: (t) => <span className="font-mono text-xs text-slate-500">{t.code}</span> },
    {
      key: 'name',
      header: 'Teacher',
      cell: (t) => (
        <div className="flex items-center gap-3">
          <Avatar name={t.fullName} size="sm" photoUrl={t.hasProfilePhoto ? `/teachers/${t.id}/photo` : null} />
          <span className="font-medium text-slate-900">{t.fullName}</span>
        </div>
      ),
    },
    { key: 'phone', header: 'Phone', cell: (t) => <span className="whitespace-nowrap text-slate-600">{t.phone}</span> },
    { key: 'email', header: 'Email', cell: (t) => <span className="text-slate-600">{t.email || '—'}</span> },
    { key: 'qualification', header: 'Qualification', cell: (t) => t.qualification || '—' },
    {
      key: 'skills',
      header: 'Teaching skills',
      cell: (t) => (
        <div className="flex flex-wrap gap-1">
          {t.skills.map((s) => (
            <Badge key={s.id} tone="brand">
              {s.name}
            </Badge>
          ))}
        </div>
      ),
    },
    { key: 'type', header: 'Type', cell: (t) => (t.teacherType === 'MAIN_TEACHER' ? <Badge tone="warning">Main Teacher</Badge> : 'Sub-Teacher') },
    { key: 'students', header: 'Current students', cell: (t) => t.currentAssignments },
    { key: 'status', header: 'Status', cell: (t) => <Badge tone={STATUS_TONE[t.status]}>{labelize(t.status)}</Badge> },
    { key: 'created', header: 'Created', cell: (t) => <span className="whitespace-nowrap text-slate-500">{formatDate(t.createdAt)}</span> },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      cell: (t) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => navigate(`/teachers/${t.id}`)}>
            View
          </Button>
          {canManage && t.id !== user?.teacherProfile?.id && (
            <>
              <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setStatusTarget(t)}>
                {t.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
              </Button>
              <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setResetTarget(t)}>
                Reset password
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const rows = query.data?.data ?? [];
  const hasFilters = !!(deferredSearch || skillId || teacherType || status);

  return (
    <>
      <PageHeader
        title="Teachers"
        description="Teacher accounts, teaching skills and current student assignments."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New teacher
            </Button>
          )
        }
      />
      {tempPassword && (
        <div className="mb-4">
          <TemporaryPasswordNotice name={tempPassword.name} password={tempPassword.password} />
        </div>
      )}
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto_auto]">
          <SearchInput value={search} onChange={(v) => changed(() => setSearch(v))} placeholder="Search by name or phone" />
          <FilterSelect
            label="Filter by skill"
            value={skillId}
            onChange={(v) => changed(() => setSkillId(v))}
            options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          />
          <FilterSelect
            label="Filter by teacher type"
            value={teacherType}
            onChange={(v) => changed(() => setTeacherType(v as TeacherType | ''))}
            options={[
              { value: '', label: 'All types' },
              { value: 'MAIN_TEACHER', label: 'Main Teacher' },
              { value: 'SUB_TEACHER', label: 'Sub-Teacher' },
            ]}
          />
          <FilterSelect
            label="Filter by status"
            value={status}
            onChange={(v) => changed(() => setStatus(v as UserStatus | ''))}
            options={[{ value: '', label: 'All statuses' }, ...USER_STATUSES.map((s) => ({ value: s, label: labelize(s) }))]}
          />
        </div>

        {query.isPending ? (
          <LoadingState label="Loading teachers…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Users className="size-6" />}
            title={hasFilters ? 'No teachers match your filters' : 'No teachers yet'}
            description={hasFilters ? 'Try adjusting the search or filters.' : canManage ? 'Create the first teacher to get started.' : undefined}
          />
        ) : (
          <>
            <DataTable columns={columns} rows={rows} rowKey={(t) => t.id} onRowClick={(t) => navigate(`/teachers/${t.id}`)} />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="teacher" onPageChange={setPage} />
          </>
        )}
      </Card>

      {canManage && <TeacherFormModal open={creating} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={!!statusTarget}
        title={statusTarget?.status === 'ACTIVE' ? 'Deactivate teacher' : 'Activate teacher'}
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        reason="required"
        message={
          statusTarget?.status === 'ACTIVE' ? (
            <>
              {statusTarget?.fullName} will be signed out and cannot receive new assignments.
              {statusTarget && statusTarget.currentAssignments > 0 && (
                <p className="mt-2 font-medium text-amber-700">
                  They currently teach {statusTarget.currentAssignments} enrollment(s). Those assignments stay on record — reassign the students.
                </p>
              )}
            </>
          ) : (
            <>{statusTarget?.fullName} will be able to sign in and receive assignments again.</>
          )
        }
        onClose={() => setStatusTarget(null)}
        onConfirm={async (reason) => {
          await teachersService.setStatus(statusTarget!.id, { status: statusTarget!.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason });
          await queryClient.invalidateQueries({ queryKey: ['teachers'] });
        }}
      />
      <ConfirmDialog
        open={!!resetTarget}
        title="Reset password"
        confirmLabel="Generate temporary password"
        message={<>Generate a temporary password for {resetTarget?.fullName}? They are signed out everywhere and must change it at next sign-in.</>}
        onClose={() => setResetTarget(null)}
        onConfirm={async () => {
          const detail = await teachersService.get(resetTarget!.id);
          const { temporaryPassword } = await resetUserPassword(detail.account!.userId);
          setTempPassword({ name: resetTarget!.fullName, password: temporaryPassword });
        }}
      />
    </>
  );
}
