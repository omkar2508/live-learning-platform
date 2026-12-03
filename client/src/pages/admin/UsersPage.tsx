import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { KeyRound, Plus, Search, ShieldBan, Users } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { inputClass } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { usersService } from '@/services/users.service';
import { ROLES, USER_STATUSES, type Role, type User, type UserStatus } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { ROLE_LABELS } from '@/utils/roles';
import { CreateUserModal } from './CreateUserModal';
import { ChangeStatusModal, ResetPasswordModal } from './UserActionModals';

const STATUS_TONE: Record<UserStatus, 'success' | 'neutral' | 'danger'> = {
  ACTIVE: 'success',
  INACTIVE: 'neutral',
  SUSPENDED: 'danger',
};

export function UsersPage() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState<User | null>(null);
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const deferredSearch = useDeferredValue(search.trim());

  const params = { search: deferredSearch || undefined, role: role || undefined, status: status || undefined, page, pageSize: 20 };
  const query = useQuery({
    queryKey: ['users', params],
    queryFn: () => usersService.list(params),
    placeholderData: keepPreviousData,
  });

  const resetPage = () => setPage(1);

  return (
    <>
      <PageHeader
        title="Users"
        description="Create accounts, assign roles, manage access and reset passwords."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New user
          </Button>
        }
      />

      <Card>
        <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              placeholder="Search by name, phone or email"
              aria-label="Search users"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                resetPage();
              }}
              className={`${inputClass(false)} pl-9`}
            />
          </div>
          <select
            aria-label="Filter by role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as Role | '');
              resetPage();
            }}
            className={inputClass(false)}
          >
            <option value="">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as UserStatus | '');
              resetPage();
            }}
            className={inputClass(false)}
          >
            <option value="">All statuses</option>
            {USER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </div>

        {query.isPending ? (
          <LoadingState label="Loading users…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState
            icon={<Users className="size-6" />}
            title="No users found"
            description={deferredSearch || role || status ? 'Try adjusting your filters.' : 'Create the first user to get started.'}
          />
        ) : (
          <>
            <div className="-mx-5 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Name</th>
                    <th className="px-5 py-3">Phone</th>
                    <th className="px-5 py-3">Roles</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Last sign-in</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {query.data.data.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{u.fullName}</p>
                        {u.email && <p className="text-xs text-slate-500">{u.email}</p>}
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap text-slate-600">{u.phone}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {u.roles.map((r) => (
                            <Badge key={r} tone="brand">
                              {ROLE_LABELS[r]}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <Badge tone={STATUS_TONE[u.status]}>{u.status.toLowerCase()}</Badge>
                        {u.mustChangePassword && <p className="mt-1 text-xs text-amber-700">Temporary password</p>}
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap text-slate-500">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="px-5 py-3">
                        {u.id !== me?.id && (
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setStatusTarget(u)}>
                              <ShieldBan className="size-4" /> <span className="sr-only sm:not-sr-only">Status</span>
                            </Button>
                            <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setResetTarget(u)}>
                              <KeyRound className="size-4" /> <span className="sr-only sm:not-sr-only">Reset</span>
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
              <p>
                {query.data.meta.total} user{query.data.meta.total === 1 ? '' : 's'}
              </p>
              {query.data.meta.totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Previous
                  </Button>
                  <span>
                    Page {page} of {query.data.meta.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={page >= query.data.meta.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </Card>

      <CreateUserModal open={creating} onClose={() => setCreating(false)} />
      <ChangeStatusModal user={statusTarget} onClose={() => setStatusTarget(null)} />
      <ResetPasswordModal user={resetTarget} onClose={() => setResetTarget(null)} />
    </>
  );
}
