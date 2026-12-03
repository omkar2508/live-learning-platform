import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { DetailList } from '@/pages/students/StudentTabs';
import { packagesService, paymentsService, receiptsService } from '@/services/finance.service';
import type { LedgerEntry, Payment } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime, labelize } from '@/utils/format';
import { formatInZone } from '@/utils/time';
import {
  ActivatePackageModal,
  AdjustPaymentModal,
  AdjustUnitsModal,
  EditPackageModal,
  ExtendPackageModal,
  FinancialBadge,
  formatMoney,
  METHOD_LABEL,
  PackageStatusBadge,
  ReceiptPdfButton,
  RecordPaymentModal,
  RefundModal,
} from './financeUi';

const ENTRY_TONE = { GRANT: 'success', CONSUMPTION: 'neutral', REVERSAL: 'brand', ADJUSTMENT: 'warning' } as const;

function LedgerTab({ packageId }: { packageId: string }) {
  const query = useQuery({ queryKey: ['packages', packageId, 'ledger'], queryFn: () => packagesService.ledger(packageId) });
  if (query.isPending) return <LoadingState label="Loading ledger…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title="No ledger entries yet" description="Units are granted when the package is activated." />;
  return (
    <DataTable<LedgerEntry>
      rows={query.data}
      rowKey={(e) => e.id}
      columns={[
        { key: 'when', header: 'When', cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.createdAt)}</span> },
        { key: 'type', header: 'Type', cell: (e) => <Badge tone={ENTRY_TONE[e.entryType]}>{labelize(e.entryType)}</Badge> },
        { key: 'delta', header: 'Units', className: 'text-right', cell: (e) => <span className={e.unitsDelta < 0 ? 'text-red-700' : 'text-emerald-700'}>{e.unitsDelta > 0 ? `+${e.unitsDelta}` : e.unitsDelta}</span> },
        { key: 'balance', header: 'Balance', className: 'text-right', cell: (e) => e.balanceAfter },
        { key: 'reason', header: 'Reason', cell: (e) => (
          <div>
            <p>{e.reason}</p>
            {e.session && <Link to={`/sessions/${e.session.id}/attendance`} className="text-xs text-brand-700 hover:underline">{e.session.batch} · {formatInZone(e.session.scheduledStartAt, e.session.timezone)}</Link>}
          </div>
        ) },
        { key: 'by', header: 'By', cell: (e) => e.createdBy.fullName },
      ]}
    />
  );
}

function PaymentsTab({ packageId }: { packageId: string }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['payments', 'package', packageId], queryFn: () => packagesService.payments(packageId) });
  const [modal, setModal] = useState<{ kind: 'adjust' | 'refund'; payment: Payment } | null>(null);
  const [voiding, setVoiding] = useState<{ receiptId: string; number: string } | null>(null);
  const issue = useMutation({
    mutationFn: ({ paymentId, replaces }: { paymentId: string; replaces?: string }) => paymentsService.issueReceipt(paymentId, replaces),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
  if (query.isPending) return <LoadingState label="Loading payments…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title="No payments recorded" />;
  return (
    <div className="space-y-4">
      {issue.isError && <Alert tone="error">{getErrorMessage(issue.error)}</Alert>}
      {query.data.map((p) => {
        const active = p.receipts.find((r) => r.status === 'ISSUED');
        const lastVoided = p.receipts.find((r) => r.status === 'VOIDED');
        return (
          <div key={p.id} className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-slate-900">{formatMoney(p.amount)} <span className="text-sm font-normal text-slate-500">· {METHOD_LABEL[p.paymentMethod]}{p.methodDescription ? ` (${p.methodDescription})` : ''} · {formatDate(p.paymentDate)}</span></p>
                <p className="text-xs text-slate-500">Recorded by {p.recordedBy.fullName} {p.transactionReference && `· Ref ${p.transactionReference}`}</p>
                {p.notes && <p className="mt-1 text-sm text-slate-600">{p.notes}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {active ? (
                  <>
                    <span className="text-xs text-slate-500">{active.receiptNumber}</span>
                    <ReceiptPdfButton receiptId={active.id} />
                    <Button variant="ghost" className="px-2.5 py-1.5 text-red-600" onClick={() => setVoiding({ receiptId: active.id, number: active.receiptNumber })}>Void</Button>
                  </>
                ) : (
                  <Button variant="secondary" className="px-2.5 py-1.5" loading={issue.isPending} onClick={() => issue.mutate({ paymentId: p.id, ...(lastVoided ? { replaces: lastVoided.id } : {}) })}>
                    {lastVoided ? 'Issue corrected receipt' : 'Issue receipt'}
                  </Button>
                )}
                {!p.refund && <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setModal({ kind: 'adjust', payment: p })}>Adjust</Button>}
                {!p.refund && <Button variant="ghost" className="px-2.5 py-1.5 text-red-600" onClick={() => setModal({ kind: 'refund', payment: p })}>Refund</Button>}
              </div>
            </div>
            {p.adjustments.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-sm">
                {p.adjustments.map((a) => (
                  <li key={a.id} className="text-slate-600">
                    <span className={Number(a.amount) < 0 ? 'text-red-700' : 'text-emerald-700'}>{Number(a.amount) > 0 ? '+' : ''}{formatMoney(a.amount)}</span> {labelize(a.adjustmentType)} — {a.reason} <span className="text-xs text-slate-400">({a.createdBy.fullName}, {formatDateTime(a.createdAt)})</span>
                  </li>
                ))}
              </ul>
            )}
            {p.refund && <Alert tone="warning">Refunded {formatMoney(p.refund.amount)} on {formatDate(p.refund.refundDate)} — {p.refund.reason}{p.refund.refundReference ? ` (ref ${p.refund.refundReference})` : ''}</Alert>}
            {p.receipts.filter((r) => r.status === 'VOIDED').length > 0 && (
              <p className="mt-2 text-xs text-slate-400">Voided receipts: {p.receipts.filter((r) => r.status === 'VOIDED').map((r) => r.receiptNumber).join(', ')}</p>
            )}
          </div>
        );
      })}
      {modal?.kind === 'adjust' && <AdjustPaymentModal payment={modal.payment} onClose={() => setModal(null)} />}
      {modal?.kind === 'refund' && <RefundModal payment={modal.payment} onClose={() => setModal(null)} />}
      <ConfirmDialog
        open={!!voiding}
        title={`Void receipt ${voiding?.number ?? ''}`}
        message="The receipt stays on record as VOID and its number is never reused. You can then issue a corrected receipt for the same payment."
        confirmLabel="Void receipt"
        reason="required"
        onConfirm={async (reason) => {
          await receiptsService.void(voiding!.receiptId, reason);
          await qc.invalidateQueries({ queryKey: ['payments'] });
          await qc.invalidateQueries({ queryKey: ['receipts'] });
        }}
        onClose={() => setVoiding(null)}
      />
    </div>
  );
}

export function PackageDetailPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['packages', id], queryFn: () => packagesService.get(id) });
  const [tab, setTab] = useState('ledger');
  const [modal, setModal] = useState<'activate' | 'edit' | 'extend' | 'adjust' | 'pay' | 'cancel' | null>(null);

  if (query.isPending) return <LoadingState label="Loading package…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  const p = query.data;
  const open = p.status === 'PENDING' || p.status === 'ACTIVE';

  return (
    <>
      <Link to="/packages" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Packages</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{p.code} <PackageStatusBadge status={p.status} /></h1>
          <p className="mt-1 text-sm text-slate-500">
            <Link to={`/students/${p.student.id}`} className="text-brand-700 hover:underline">{p.student.fullName}</Link> · {p.skill.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.status === 'PENDING' && <Button onClick={() => setModal('activate')}>Activate</Button>}
          {p.status === 'PENDING' && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
          {p.status !== 'CANCELLED' && <Button variant="secondary" onClick={() => setModal('pay')}>Record payment</Button>}
          {(p.status === 'ACTIVE' || p.status === 'EXPIRED') && <Button variant="secondary" onClick={() => setModal('extend')}>Change expiry</Button>}
          {p.status === 'ACTIVE' && <Button variant="secondary" onClick={() => setModal('adjust')}>Adjust units</Button>}
          {open && <Button variant="danger" onClick={() => setModal('cancel')}>Cancel</Button>}
        </div>
      </div>
      {p.financial.needsReview && <div className="mb-4"><Alert tone="warning">Net paid is below zero — please review this package&apos;s payments.</Alert></div>}

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title="Entitlement">
          <DetailList
            items={[
              ['Units remaining', <span className="text-lg font-semibold">{p.status === 'PENDING' ? `— (${p.unitsTotal} on activation)` : p.unitsRemaining}</span>],
              ['Units granted / consumed', p.status === 'PENDING' ? '—' : `${p.unitsGranted} / ${p.unitsConsumed}`],
              ['Validity', p.startDate ? `${formatDate(p.startDate)} – ${formatDate(p.expiryDate)} (inclusive)` : `${p.validityDays} days from activation`],
              ['Units per class', `60 min = ${p.policySnapshot.unitsByDuration['60']} · 120 min = ${p.policySnapshot.unitsByDuration['120']}`],
              ['Activated', p.activatedAt ? `${formatDateTime(p.activatedAt)} by ${p.activatedBy?.fullName ?? '—'}` : '—'],
              ...(p.activationReason ? [['Activation reason', p.activationReason] as [string, string]] : []),
              ...(p.cancelReason ? [['Cancelled', `${formatDateTime(p.cancelledAt)} — ${p.cancelReason}`] as [string, string]] : []),
              ['Notes', p.notes || '—'],
            ]}
          />
        </Card>
        <Card title="Payment status" actions={<FinancialBadge state={p.financial.state} />}>
          <DetailList
            items={[
              ['Amount due', formatMoney(p.financial.amountDue)],
              ['Payments', formatMoney(p.financial.totalPaid)],
              ['Adjustments', formatMoney(p.financial.totalAdjustments)],
              ['Refunded', formatMoney(p.financial.totalRefunded)],
              ['Net paid', formatMoney(p.financial.netPaid)],
              ['Outstanding', <span className="font-semibold">{formatMoney(p.financial.outstanding)}</span>],
            ]}
          />
        </Card>
      </div>

      <Card>
        <Tabs tabs={[{ id: 'ledger', label: 'Unit ledger' }, { id: 'payments', label: 'Payments & receipts' }, { id: 'expiry', label: `Expiry history (${p.expiryHistory.length})` }]} active={tab} onChange={setTab} />
        <TabPanel id="ledger" active={tab}><LedgerTab packageId={p.id} /></TabPanel>
        <TabPanel id="payments" active={tab}><PaymentsTab packageId={p.id} /></TabPanel>
        <TabPanel id="expiry" active={tab}>
          {p.expiryHistory.length === 0 ? (
            <EmptyState title="No expiry changes" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {p.expiryHistory.map((c) => (
                <li key={c.id} className="py-3 text-sm">
                  <p className="font-medium text-slate-900">{formatDate(c.previousExpiryDate)} → {formatDate(c.newExpiryDate)} {c.daysExtended ? `(+${c.daysExtended} days)` : ''}</p>
                  <p className="text-slate-600">{c.reason}</p>
                  <p className="text-xs text-slate-400">{c.changedBy.fullName} · {formatDateTime(c.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      </Card>

      {modal === 'activate' && <ActivatePackageModal pkg={p} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditPackageModal pkg={p} onClose={() => setModal(null)} />}
      {modal === 'extend' && <ExtendPackageModal pkg={p} onClose={() => setModal(null)} />}
      {modal === 'adjust' && <AdjustUnitsModal pkg={p} onClose={() => setModal(null)} />}
      {modal === 'pay' && <RecordPaymentModal pkg={p} onClose={() => setModal(null)} />}
      <ConfirmDialog
        open={modal === 'cancel'}
        title={`Cancel ${p.code}`}
        message="The package stops providing units. Its ledger, payments and attendance history are kept. Refunds (if any) are recorded separately."
        confirmLabel="Cancel package"
        reason="required"
        onConfirm={async (reason) => {
          await packagesService.cancel(p.id, reason);
          await qc.invalidateQueries({ queryKey: ['packages'] });
        }}
        onClose={() => setModal(null)}
      />
    </>
  );
}
