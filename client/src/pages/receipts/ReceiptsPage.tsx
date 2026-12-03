import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Receipt as ReceiptIcon } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { Pagination } from '@/components/ui/Pagination';
import { FilterSelect, SearchInput } from '@/components/ui/SearchInput';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { formatMoney, METHOD_LABEL, ReceiptPdfButton } from '@/pages/packages/financeUi';
import { DetailList } from '@/pages/students/StudentTabs';
import { receiptsService } from '@/services/finance.service';
import type { Receipt, ReceiptStatus } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime } from '@/utils/format';

function ReceiptModal({ receipt, onClose, onVoid }: { receipt: Receipt; onClose: () => void; onVoid: () => void }) {
  const s = receipt.snapshot;
  return (
    <Modal open onClose={onClose} title={`Receipt ${receipt.receiptNumber}`} size="lg">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Badge tone={receipt.status === 'ISSUED' ? 'success' : 'danger'}>{receipt.status === 'ISSUED' ? 'Issued' : 'Void'}</Badge>
          <div className="flex gap-2">
            <ReceiptPdfButton receiptId={receipt.id} label="Open PDF" variant="secondary" />
            {receipt.status === 'ISSUED' && <Button variant="danger" className="px-2.5 py-1.5" onClick={onVoid}>Void</Button>}
          </div>
        </div>
        <DetailList
          items={[
            ['Issued', `${formatDate(receipt.issueDate)} by ${receipt.createdBy.fullName}`],
            ['Student', `${s.student.fullName} (${s.student.code})`],
            ['Skill / package', `${s.skill} · ${s.package.code} (${s.package.unitsTotal} units)`],
            ['Amount received', formatMoney(s.payment.amount)],
            ['Method', `${METHOD_LABEL[s.payment.paymentMethod]}${s.payment.methodDescription ? ` (${s.payment.methodDescription})` : ''}`],
            ['Reference', s.payment.transactionReference ?? '—'],
            ['Payment date', formatDate(s.payment.paymentDate)],
            ['Balance at issue', `Paid ${formatMoney(s.balance.netPaid)} · Outstanding ${formatMoney(s.balance.outstanding)}`],
            ...(s.replacesReceiptNumber ? [['Replaces', s.replacesReceiptNumber] as [string, string]] : []),
            ...(receipt.status === 'VOIDED' ? [['Voided', `${formatDateTime(receipt.voidedAt)} by ${receipt.voidedBy?.fullName ?? '—'} — ${receipt.voidReason}`] as [string, string]] : []),
          ]}
        />
        <p className="text-xs text-slate-500">This is the snapshot stored when the receipt was issued; later changes to the student or package do not alter it.</p>
        <div className="text-right"><Link to={`/packages/${receipt.packageId}`} className="text-sm text-brand-700 hover:underline">Open package →</Link></div>
      </div>
    </Modal>
  );
}

export function ReceiptsPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ReceiptStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Receipt | null>(null);
  const [voiding, setVoiding] = useState<Receipt | null>(null);
  const deferred = useDeferredValue(search.trim());
  const params = { search: deferred || undefined, status: status || undefined, from: from || undefined, to: to || undefined, page, pageSize: 20 };
  const query = useQuery({ queryKey: ['receipts', 'list', params], queryFn: () => receiptsService.list(params), placeholderData: keepPreviousData });
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  return (
    <>
      <PageHeader title="Receipts" description="One receipt per payment, numbered REC-YYYYMMDD-NNN. Voided receipts keep their number; a corrected receipt references the voided one." />
      <Card>
        <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <SearchInput value={search} onChange={set(setSearch)} placeholder="Receipt number or student" />
          <FilterSelect label="Status" value={status} onChange={(v) => set(setStatus)(v as ReceiptStatus | '')} options={[{ value: '', label: 'All' }, { value: 'ISSUED', label: 'Issued' }, { value: 'VOIDED', label: 'Void' }]} />
          <TextField label="From" type="date" value={from} onChange={(e) => set(setFrom)(e.target.value)} />
          <TextField label="To" type="date" value={to} onChange={(e) => set(setTo)(e.target.value)} />
        </div>
        {query.isPending ? (
          <LoadingState label="Loading receipts…" />
        ) : query.isError ? (
          <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : query.data.data.length === 0 ? (
          <EmptyState icon={<ReceiptIcon className="size-6" />} title="No receipts found" />
        ) : (
          <>
            <DataTable<Receipt>
              rows={query.data.data}
              rowKey={(r) => r.id}
              onRowClick={setSelected}
              columns={[
                { key: 'no', header: 'Receipt', cell: (r) => <span className="font-mono text-xs">{r.receiptNumber}</span> },
                { key: 'date', header: 'Issued', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.issueDate)}</span> },
                { key: 'student', header: 'Student', cell: (r) => <span className="font-medium text-slate-900">{r.studentName}</span> },
                { key: 'skill', header: 'Skill', cell: (r) => r.skill },
                { key: 'method', header: 'Method', cell: (r) => METHOD_LABEL[r.paymentMethod] },
                { key: 'status', header: 'Status', cell: (r) => <Badge tone={r.status === 'ISSUED' ? 'success' : 'danger'}>{r.status === 'ISSUED' ? 'Issued' : 'Void'}</Badge> },
                { key: 'amount', header: 'Amount', className: 'text-right', cell: (r) => <span className="whitespace-nowrap">{formatMoney(r.amount)}</span> },
                { key: 'pdf', header: '', className: 'text-right', cell: (r) => <ReceiptPdfButton receiptId={r.id} /> },
              ]}
            />
            <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="receipt" plural="receipts" onPageChange={setPage} />
          </>
        )}
      </Card>
      {selected && <ReceiptModal receipt={selected} onClose={() => setSelected(null)} onVoid={() => { setVoiding(selected); setSelected(null); }} />}
      <ConfirmDialog
        open={!!voiding}
        title={`Void receipt ${voiding?.receiptNumber ?? ''}`}
        message="The receipt stays on record as VOID and its number is never reused. Issue a corrected receipt from the package's payments tab."
        confirmLabel="Void receipt"
        reason="required"
        onConfirm={async (reason) => {
          await receiptsService.void(voiding!.id, reason);
          await qc.invalidateQueries({ queryKey: ['receipts'] });
          await qc.invalidateQueries({ queryKey: ['payments'] });
        }}
        onClose={() => setVoiding(null)}
      />
    </>
  );
}
