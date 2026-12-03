import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { formatMoney, METHOD_LABEL } from '@/pages/packages/financeUi';
import { paymentsService } from '@/services/finance.service';
import { PAYMENT_METHODS, type Payment, type PaymentMethod } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { formatDate } from '@/utils/format';

/** All payments (immutable). Adjustments, refunds and receipts are managed from the package page. */
export function PaymentsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const deferred = useDeferredValue(search.trim());
  const params = { search: deferred || undefined, method: method || undefined, from: from || undefined, to: to || undefined, page, pageSize: 20 };
  const query = useQuery({ queryKey: ['payments', 'list', params], queryFn: () => paymentsService.list(params), placeholderData: keepPreviousData });
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  return (
    <>
      <PageHeader title="Payments" description="Manually recorded payments. Records are permanent; corrections are adjustments, and refunds are full refunds." />
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <SearchInput value={search} onChange={set(setSearch)} placeholder="Student name or reference" />
          <FilterSelect label="Method" value={method} onChange={(v) => set(setMethod)(v as PaymentMethod | '')} options={[{ value: '', label: 'All methods' }, ...PAYMENT_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))]} />
          <TextField label="From" type="date" value={from} onChange={(e) => set(setFrom)(e.target.value)} />
          <TextField label="To" type="date" value={to} onChange={(e) => set(setTo)(e.target.value)} />
        </div>
        {query.isPending ? (
          <LoadingState label="Loading payments…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState icon={<CreditCard className="size-6" />} title="No payments found" description="Record payments from a package page." />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap gap-4 rounded-lg bg-slate-50 px-4 py-3 text-sm">
              <span><span className="text-slate-500">Total (filtered):</span> <span className="font-semibold">{formatMoney(query.data.meta.totalAmount)}</span></span>
              {Object.entries(query.data.meta.totalsByMethod).map(([m, v]) => (
                <span key={m}><span className="text-slate-500">{METHOD_LABEL[m as PaymentMethod]}:</span> {formatMoney(v)}</span>
              ))}
            </div>
            <DataTable<Payment>
              rows={query.data.data}
              rowKey={(p) => p.id}
              onRowClick={(p) => navigate(`/packages/${p.package.id}`)}
              columns={[
                { key: 'date', header: 'Date', cell: (p) => <span className="whitespace-nowrap">{formatDate(p.paymentDate)}</span> },
                { key: 'student', header: 'Student', cell: (p) => <span className="font-medium text-slate-900">{p.student.fullName}</span> },
                { key: 'pkg', header: 'Package', cell: (p) => <span className="font-mono text-xs">{p.package.code}</span> },
                { key: 'method', header: 'Method', cell: (p) => METHOD_LABEL[p.paymentMethod] },
                { key: 'ref', header: 'Reference', cell: (p) => p.transactionReference ?? '—' },
                { key: 'receipt', header: 'Receipt', cell: (p) => p.receipts.find((r) => r.status === 'ISSUED')?.receiptNumber ?? <span className="text-slate-400">none</span> },
                { key: 'flags', header: '', cell: (p) => (
                  <span className="flex gap-1">
                    {p.adjustments.length > 0 && <Badge tone="warning">Adjusted</Badge>}
                    {p.refund && <Badge tone="danger">Refunded</Badge>}
                  </span>
                ) },
                { key: 'amount', header: 'Amount', className: 'text-right', cell: (p) => <span className="font-medium whitespace-nowrap">{formatMoney(p.amount)}</span> },
              ]}
            />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="payment" plural="payments" onPageChange={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
