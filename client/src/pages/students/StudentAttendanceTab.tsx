import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { AttendanceBadge, FinancialBadge, formatMoney, PackageStatusBadge } from '@/pages/packages/financeUi';
import { studentsService } from '@/services/academy.service';
import { attendanceService, packagesService } from '@/services/finance.service';
import type { AttendanceListItem, Entitlement, Package } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize } from '@/utils/format';
import { formatInZone } from '@/utils/time';

const isFull = (p: Package | Entitlement): p is Package => 'financial' in p;

/** Packages per enrollment, as the API projects them for the viewer (students and teachers never see money). */
export function StudentPackages({ studentProfileId, compact = false }: { studentProfileId: string; compact?: boolean }) {
  const enrollments = useQuery({ queryKey: ['students', 'enrollments', studentProfileId], queryFn: () => studentsService.listEnrollments(studentProfileId) });
  const packages = useQueries({
    queries: (enrollments.data ?? []).map((e) => ({ queryKey: ['packages', 'enrollment', e.id], queryFn: () => packagesService.forEnrollment(e.id) })),
  });
  if (enrollments.isPending) return <LoadingState label="Loading packages…" />;
  if (enrollments.isError) return <ErrorState message={getErrorMessage(enrollments.error)} />;
  if (enrollments.data.length === 0) return <EmptyState title="No enrollments" />;
  return (
    <div className="space-y-4">
      {enrollments.data.map((e, i) => {
        const q = packages[i];
        const list = (q?.data ?? []).filter((p) => !compact || p.status === 'ACTIVE' || p.status === 'PENDING');
        return (
          <div key={e.id}>
            <p className="mb-1 text-sm font-semibold text-slate-900">{e.skill.name}</p>
            {q?.isPending ? (
              <LoadingState />
            ) : q?.isError ? (
              <p className="text-sm text-red-600">{getErrorMessage(q.error)}</p>
            ) : list.length === 0 ? (
              <p className="text-sm text-slate-500">{compact ? 'No active package.' : 'No packages yet.'}</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {list.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      {isFull(p) ? <Link to={`/packages/${p.id}`} className="font-mono text-xs text-brand-700 hover:underline">{p.code}</Link> : <span className="font-mono text-xs text-slate-500">{p.code}</span>}
                      <PackageStatusBadge status={p.status} />
                    </span>
                    <span className="text-slate-700">
                      <span className="font-semibold">{p.status === 'PENDING' ? '—' : p.unitsRemaining}</span>
                      {p.unitsTotal !== undefined && p.status !== 'PENDING' ? ` / ${p.unitsGranted ?? p.unitsTotal}` : ''} units left
                      {p.expiryDate && ` · valid until ${formatDate(p.expiryDate)}`}
                    </span>
                    {isFull(p) && (
                      <span className="flex items-center gap-2"><FinancialBadge state={p.financial.state} />{Number(p.financial.outstanding) > 0 && <span className="text-xs text-slate-500">{formatMoney(p.financial.outstanding)} due</span>}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function StudentAttendanceHistory({ studentProfileId, pageSize = 15 }: { studentProfileId: string; pageSize?: number }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['attendance', 'student', studentProfileId, page, pageSize],
    queryFn: () => attendanceService.forStudent(studentProfileId, { page, pageSize }),
    placeholderData: keepPreviousData,
  });
  if (query.isPending) return <LoadingState label="Loading attendance…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.data.length === 0) return <EmptyState title="No attendance records yet" />;
  return (
    <>
      <DataTable<AttendanceListItem>
        rows={query.data.data}
        rowKey={(r) => r.id}
        columns={[
          { key: 'when', header: 'Class', cell: (r) => <Link to={`/sessions/${r.session.id}`} className="whitespace-nowrap text-brand-700 hover:underline">{formatInZone(r.session.scheduledStartAt, r.session.timezone)}</Link> },
          { key: 'batch', header: 'Batch', cell: (r) => `${r.session.batch} · ${r.session.skill}` },
          { key: 'status', header: 'Attendance', cell: (r) => <AttendanceBadge status={r.status} /> },
          { key: 'final', header: '', cell: (r) => (r.finalized ? <Badge tone="neutral">Final</Badge> : <Badge tone="warning">Draft</Badge>) },
          { key: 'units', header: 'Units', className: 'text-right', cell: (r) => (r.finalized ? (r.chargeUnits ?? 0) : '—') },
          { key: 'detail', header: 'Detail', cell: (r) => [r.cancellationTiming && `${labelize(r.cancellationTiming)} cancellation`, r.version > 0 && 'corrected'].filter(Boolean).join(' · ') || '—' },
        ]}
      />
      <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="record" plural="records" onPageChange={setPage} />
    </>
  );
}

export function StudentAttendanceTab({ studentProfileId }: { studentProfileId: string }) {
  return (
    <div className="space-y-8">
      <section>
        <h3 className="mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">Packages</h3>
        <StudentPackages studentProfileId={studentProfileId} />
      </section>
      <section>
        <h3 className="mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">Attendance history</h3>
        <StudentAttendanceHistory studentProfileId={studentProfileId} />
      </section>
    </div>
  );
}
