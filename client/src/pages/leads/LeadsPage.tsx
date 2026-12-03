import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Megaphone, Plus } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { inputClass } from '@/components/ui/TextField';
import { useSkills } from '@/hooks/useSkills';
import { leadsService, type LeadListParams } from '@/services/operations.service';
import { LEAD_STATUSES, type Lead, type LeadStatus } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime, labelize } from '@/utils/format';
import { LeadFormModal } from './LeadFormModal';
import { FollowUpBadge, LeadStatusBadge } from './leadUi';

type FollowUp = NonNullable<LeadListParams['followUp']>;

function SummaryTile({ label, value, active, tone = 'slate', onClick }: { label: string; value: number | undefined; active: boolean; tone?: 'slate' | 'red' | 'amber'; onClick: () => void }) {
  const color = tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900';
  return (
    <button
      onClick={onClick}
      className={`rounded-xl bg-white p-4 text-left shadow-sm ring-1 transition ${active ? 'ring-2 ring-brand-600' : 'ring-slate-200 hover:ring-slate-300'}`}
    >
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${color}`}>{value ?? '…'}</p>
    </button>
  );
}

export function LeadsPage() {
  const navigate = useNavigate();
  const skills = useSkills();
  const sources = useQuery({ queryKey: ['lead-sources'], queryFn: leadsService.sources });
  const summary = useQuery({ queryKey: ['leads', 'summary'], queryFn: leadsService.summary });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<LeadStatus | ''>('');
  const [skillId, setSkillId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [followUp, setFollowUp] = useState<FollowUp | ''>('');
  const [createdFrom, setCreatedFrom] = useState('');
  const [createdTo, setCreatedTo] = useState('');
  const [sort, setSort] = useState<'createdAt' | 'nextFollowUpAt'>('createdAt');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const deferredSearch = useDeferredValue(search.trim());

  const params: LeadListParams = {
    search: deferredSearch || undefined,
    status: status || undefined,
    skillId: skillId || undefined,
    sourceId: sourceId || undefined,
    followUp: followUp || undefined,
    createdFrom: createdFrom || undefined,
    createdTo: createdTo || undefined,
    sort,
    order: sort === 'nextFollowUpAt' ? 'asc' : 'desc',
    page,
    pageSize: 20,
  };
  const query = useQuery({ queryKey: ['leads', 'list', params], queryFn: () => leadsService.list(params), placeholderData: keepPreviousData });
  const set = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  const pickStatus = (s: LeadStatus | '') => {
    setFollowUp('');
    set(setStatus)(status === s ? '' : s);
  };
  const pickFollowUp = (f: FollowUp) => {
    setStatus('');
    set(setFollowUp)(followUp === f ? '' : f);
  };
  const s = summary.data;

  return (
    <>
      <PageHeader
        title="Leads"
        description="Enquiries from first contact to demo and conversion."
        actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> New enquiry</Button>}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
        <SummaryTile label="Total" value={s?.total} active={!status && !followUp} onClick={() => { setStatus(''); setFollowUp(''); setPage(1); }} />
        {LEAD_STATUSES.map((st) => (
          <SummaryTile key={st} label={labelize(st)} value={s?.byStatus[st]} active={status === st} onClick={() => pickStatus(st)} />
        ))}
        <SummaryTile label="Due today" value={s?.followUpsDueToday} tone="amber" active={followUp === 'today'} onClick={() => pickFollowUp('today')} />
        <SummaryTile label="Overdue" value={s?.overdueFollowUps} tone="red" active={followUp === 'overdue'} onClick={() => pickFollowUp('overdue')} />
      </div>

      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <SearchInput value={search} onChange={set(setSearch)} placeholder="Search name, phone or email" />
          <FilterSelect label="Status" value={status} onChange={(v) => set(setStatus)(v as LeadStatus | '')} options={[{ value: '', label: 'All statuses' }, ...LEAD_STATUSES.map((x) => ({ value: x, label: labelize(x) }))]} />
          <FilterSelect label="Skill" value={skillId} onChange={set(setSkillId)} options={[{ value: '', label: 'All skills' }, ...(skills.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
          <FilterSelect label="Source" value={sourceId} onChange={set(setSourceId)} options={[{ value: '', label: 'All sources' }, ...(sources.data ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
          <FilterSelect
            label="Follow-up"
            value={followUp}
            onChange={(v) => set(setFollowUp)(v as FollowUp | '')}
            options={[
              { value: '', label: 'Any follow-up' },
              { value: 'overdue', label: 'Overdue' },
              { value: 'today', label: 'Due today' },
              { value: 'upcoming', label: 'Upcoming' },
              { value: 'none', label: 'Not scheduled' },
            ]}
          />
          <input type="date" aria-label="Created from" value={createdFrom} onChange={(e) => set(setCreatedFrom)(e.target.value)} className={inputClass(false)} />
          <input type="date" aria-label="Created to" value={createdTo} onChange={(e) => set(setCreatedTo)(e.target.value)} className={inputClass(false)} />
          <FilterSelect
            label="Sort"
            value={sort}
            onChange={(v) => set(setSort)(v as typeof sort)}
            options={[
              { value: 'createdAt', label: 'Newest first' },
              { value: 'nextFollowUpAt', label: 'Next follow-up first' },
            ]}
          />
        </div>

        {query.isPending ? (
          <LoadingState label="Loading leads…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState icon={<Megaphone className="size-6" />} title="No leads found" description="Create an enquiry or adjust the filters." />
        ) : (
          <>
            <DataTable<Lead>
              rows={query.data.data}
              rowKey={(l) => l.id}
              onRowClick={(l) => navigate(`/leads/${l.id}`)}
              columns={[
                { key: 'code', header: 'Lead ID', cell: (l) => <span className="font-mono text-xs text-slate-500">{l.code}</span> },
                { key: 'name', header: 'Name', cell: (l) => <span className="font-medium text-slate-900">{l.fullName}</span> },
                { key: 'phone', header: 'Phone', cell: (l) => <span className="whitespace-nowrap text-slate-600">{l.phone}</span> },
                { key: 'skill', header: 'Interested skill', cell: (l) => l.interestedSkill.name },
                { key: 'source', header: 'Source', cell: (l) => l.source.name },
                { key: 'status', header: 'Status', cell: (l) => <LeadStatusBadge status={l.status} /> },
                { key: 'last', header: 'Last contact', cell: (l) => <span className="whitespace-nowrap text-slate-500">{l.lastContactAt ? formatDate(l.lastContactAt) : '—'}</span> },
                {
                  key: 'next',
                  header: 'Next follow-up',
                  cell: (l) => (
                    <span className="flex flex-wrap items-center gap-1.5 whitespace-nowrap text-slate-600">
                      {l.nextFollowUpAt ? formatDateTime(l.nextFollowUpAt) : '—'} <FollowUpBadge state={l.followUpState} />
                    </span>
                  ),
                },
                { key: 'created', header: 'Created', cell: (l) => <span className="whitespace-nowrap text-slate-500">{formatDate(l.createdAt)}</span> },
                {
                  key: 'actions',
                  header: 'Actions',
                  className: 'text-right',
                  cell: (l) => (
                    <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => navigate(`/leads/${l.id}`)}>View</Button>
                  ),
                },
              ]}
            />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="lead" onPageChange={setPage} />
          </>
        )}
      </Card>
      <LeadFormModal open={creating} onClose={() => setCreating(false)} onSaved={(id) => navigate(`/leads/${id}`)} />
    </>
  );
}
