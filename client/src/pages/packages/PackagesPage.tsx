import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, IndianRupee, Package as PackageIcon, Plus, Timer } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { StatCard } from '@/components/StatCard';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useSkills } from '@/hooks/useSkills';
import { packagesService } from '@/services/finance.service';
import { PACKAGE_STATUSES, type Package, type PackageStatus } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize } from '@/utils/format';
import { CreatePackageModal, FinancialBadge, formatMoney, PackageStatusBadge } from './financeUi';

export function PackagesPage() {
  const navigate = useNavigate();
  const skills = useSkills();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<PackageStatus | ''>('');
  const [skillId, setSkillId] = useState('');
  const [expiring, setExpiring] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const deferred = useDeferredValue(search.trim());
  const params = { search: deferred || undefined, status: status || undefined, skillId: skillId || undefined, expiringWithinDays: expiring ? Number(expiring) : undefined, page, pageSize: 20 };
  const query = useQuery({ queryKey: ['packages', 'list', params], queryFn: () => packagesService.list(params), placeholderData: keepPreviousData });
  const summary = useQuery({ queryKey: ['packages', 'summary'], queryFn: packagesService.summary });
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };
  const s = summary.data;

  return (
    <>
      <PageHeader title="Packages" description="Unit packages per enrollment. The unit ledger is the source of truth for remaining units." actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> New package</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active packages" icon={PackageIcon} value={s ? s.byStatus.ACTIVE : '…'} />
        <StatCard label="Pending activation" icon={Timer} value={s ? s.byStatus.PENDING : '…'} />
        <StatCard label="Expiring within 7 days" icon={AlertTriangle} value={s ? s.expiringWithin7Days : '…'} />
        <StatCard label="Outstanding (open packages)" icon={IndianRupee} value={s ? formatMoney(s.totalOutstandingOnOpenPackages) : '…'} />
      </div>
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <SearchInput value={search} onChange={set(setSearch)} placeholder="Search student name or phone" />
          <FilterSelect label="Status" value={status} onChange={(v) => set(setStatus)(v as PackageStatus | '')} options={[{ value: '', label: 'All statuses' }, ...PACKAGE_STATUSES.map((x) => ({ value: x, label: labelize(x) }))]} />
          <FilterSelect label="Skill" value={skillId} onChange={set(setSkillId)} options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
          <FilterSelect label="Expiry" value={expiring} onChange={set(setExpiring)} options={[{ value: '', label: 'Any expiry' }, { value: '7', label: 'Expiring in 7 days' }, { value: '14', label: 'Expiring in 14 days' }]} />
        </div>
        {query.isPending ? (
          <LoadingState label="Loading packages…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState icon={<PackageIcon className="size-6" />} title="No packages found" description="Create a package for an active enrollment." />
        ) : (
          <>
            <DataTable<Package>
              rows={query.data.data}
              rowKey={(p) => p.id}
              onRowClick={(p) => navigate(`/packages/${p.id}`)}
              columns={[
                { key: 'code', header: 'Package', cell: (p) => <span className="font-mono text-xs text-slate-700">{p.code}</span> },
                { key: 'student', header: 'Student', cell: (p) => <span className="font-medium text-slate-900">{p.student.fullName}</span> },
                { key: 'skill', header: 'Skill', cell: (p) => p.skill.name },
                { key: 'units', header: 'Units left', cell: (p) => (p.status === 'PENDING' ? <span className="text-slate-400">{p.unitsTotal} on activation</span> : `${p.unitsRemaining} / ${p.unitsGranted}`) },
                { key: 'expiry', header: 'Valid', cell: (p) => <span className="whitespace-nowrap">{p.startDate ? `${formatDate(p.startDate)} – ${formatDate(p.expiryDate)}` : '—'}</span> },
                { key: 'status', header: 'Status', cell: (p) => <PackageStatusBadge status={p.status} /> },
                { key: 'money', header: 'Payment', cell: (p) => <FinancialBadge state={p.financial.state} /> },
                { key: 'out', header: 'Outstanding', className: 'text-right', cell: (p) => <span className="whitespace-nowrap">{formatMoney(p.financial.outstanding)}</span> },
              ]}
            />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="package" plural="packages" onPageChange={setPage} />
          </>
        )}
      </Card>
      <CreatePackageModal open={creating} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/packages/${id}`)} />
    </>
  );
}
