import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, Pencil, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { DetailList } from '@/pages/students/StudentTabs';
import { demosService, leadsService } from '@/services/operations.service';
import { INTERACTION_TYPES, LEAD_MANUAL_TRANSITIONS, type InteractionType, type LeadDetail, type LeadStatus } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { formatDateTime, labelize } from '@/utils/format';
import { formatInZone, localInputToIso } from '@/utils/time';
import { ConvertLeadModal } from './ConvertLeadModal';
import { LeadFormModal } from './LeadFormModal';
import { FollowUpBadge, LeadStatusBadge } from './leadUi';

function InteractionsCard({ lead }: { lead: LeadDetail }) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<InteractionType>('PHONE_CALL');
  const [notes, setNotes] = useState('');
  const [next, setNext] = useState('');
  const list = useQuery({ queryKey: ['leads', lead.id, 'interactions'], queryFn: () => leadsService.interactions(lead.id) });
  const add = useMutation({
    mutationFn: () => leadsService.addInteraction(lead.id, { interactionType: type, notes, nextFollowUpAt: localInputToIso(next) }),
    onSuccess: async () => {
      setNotes('');
      setNext('');
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  return (
    <Card title="Follow-ups" description="Every interaction is kept; notes are never overwritten.">
      <form className="mb-5 space-y-3 rounded-lg bg-slate-50 p-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        {add.isError && <Alert tone="error">{getErrorMessage(add.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Interaction" options={INTERACTION_TYPES.map((t) => ({ value: t, label: labelize(t) }))} value={type} onChange={(e) => setType(e.target.value as InteractionType)} />
          <TextField label="Next follow-up (optional)" type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} hint="Leave empty if no further follow-up is needed." />
        </div>
        <TextAreaField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        <Button type="submit" loading={add.isPending} disabled={notes.trim().length < 2}>Record interaction</Button>
      </form>
      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState message={getErrorMessage(list.error)} onRetry={() => list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState title="No interactions yet" description="Record the first call or message." />
      ) : (
        <ol className="space-y-3">
          {list.data.map((i) => (
            <li key={i.id} className="rounded-lg p-3 ring-1 ring-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium text-slate-900">{labelize(i.interactionType)}</span>
                <span className="text-slate-500">{formatDateTime(i.interactionDate)} · {i.createdBy.fullName}</span>
              </div>
              <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{i.notes}</p>
              {i.nextFollowUpAt && <p className="mt-1 text-xs text-slate-500">Next follow-up: {formatDateTime(i.nextFollowUpAt)}</p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function BookDemoModal({ lead, open, onClose }: { lead: LeadDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [slotId, setSlotId] = useState('');
  const [notes, setNotes] = useState('');
  const slots = useQuery({
    queryKey: ['demo-slots', 'available', lead.interestedSkill.id],
    queryFn: () => demosService.slots({ skillId: lead.interestedSkill.id, available: true, from: new Date().toISOString(), pageSize: 100 }),
    enabled: open,
  });
  const book = useMutation({
    mutationFn: () => demosService.book({ leadId: lead.id, demoSlotId: slotId, ...(notes ? { notes } : {}) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
      await queryClient.invalidateQueries({ queryKey: ['demo-slots'] });
      setSlotId('');
      onClose();
    },
  });
  const options = (slots.data?.data ?? []).map((s) => ({
    value: s.id,
    label: `${formatInZone(s.scheduledStartAt, s.timezone)} · ${s.mainTeacher.fullName} · ${s.available} of ${s.capacity} free`,
  }));
  return (
    <Modal open={open} onClose={() => { book.reset(); onClose(); }} title={`Book a ${lead.interestedSkill.name} demo`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); book.mutate(); }}>
        {book.isError && <Alert tone="error">{getErrorMessage(book.error)}</Alert>}
        {!slots.isPending && options.length === 0 ? (
          <Alert tone="warning">No upcoming {lead.interestedSkill.name} demo slots with free places. Create one in Demo Management.</Alert>
        ) : (
          <SelectField label="Demo slot" placeholder="Select a slot…" options={options} value={slotId} onChange={(e) => setSlotId(e.target.value)} />
        )}
        <TextAreaField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={book.isPending} disabled={!slotId}>Book demo</Button>
        </div>
      </form>
    </Modal>
  );
}

export function LeadDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['leads', 'detail', id], queryFn: () => leadsService.get(id) });
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const [converting, setConverting] = useState(false);
  const [statusTo, setStatusTo] = useState<LeadStatus | null>(null);
  const [cancelBooking, setCancelBooking] = useState<string | null>(null);

  if (query.isPending) return <LoadingState label="Loading lead…" />;
  if (query.isError) return <Card><ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} /></Card>;
  const lead = query.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['leads'] });
  const transitions = LEAD_MANUAL_TRANSITIONS[lead.status];
  const bookable = ['NEW', 'CONTACTED', 'DEMO_DONE'].includes(lead.status);

  return (
    <>
      <Link to="/leads" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"><ArrowLeft className="size-4" /> Leads</Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{lead.fullName}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className="font-mono">{lead.code}</span>
            <LeadStatusBadge status={lead.status} />
            <FollowUpBadge state={lead.followUpState} />
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lead.status !== 'CONVERTED' && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>}
          {bookable && <Button variant="secondary" onClick={() => setBooking(true)}><CalendarPlus className="size-4" /> Book demo</Button>}
          {lead.status === 'DEMO_DONE' && <Button onClick={() => setConverting(true)}><UserCheck className="size-4" /> Convert to student</Button>}
          {transitions.map((t) => (
            <Button key={t} variant={t === 'CLOSED' ? 'danger' : 'ghost'} onClick={() => setStatusTo(t)}>
              {t === 'CLOSED' ? 'Close lead' : t === 'CONTACTED' && lead.status === 'CLOSED' ? 'Reopen' : `Mark ${labelize(t).toLowerCase()}`}
            </Button>
          ))}
        </div>
      </div>

      {lead.conversion && (
        <div className="mb-6">
          <Alert tone={lead.conversion.pendingSteps.length ? 'warning' : 'success'} title={`Converted on ${formatDateTime(lead.conversion.convertedAt)}`}>
            Student{' '}
            <Link to={`/students/${lead.conversion.studentProfileId}`} className="font-semibold underline">
              {lead.conversion.studentName} ({lead.conversion.studentCode})
            </Link>
            .{' '}
            {lead.conversion.pendingSteps.length
              ? `Pending: ${lead.conversion.pendingSteps.map((p) => (p === 'TEACHER_ASSIGNMENT' ? 'teacher assignment' : 'batch membership')).join(' and ')}.`
              : 'Teacher and batch are set.'}
          </Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Enquiry">
            <DetailList
              items={[
                ['Phone', lead.phone],
                ['Email', lead.email],
                ['Interested skill', lead.interestedSkill.name],
                ['Source', lead.source.name],
                ['Last contact', lead.lastContactAt ? formatDateTime(lead.lastContactAt) : null],
                ['Next follow-up', lead.nextFollowUpAt ? formatDateTime(lead.nextFollowUpAt) : null],
                ['Created', `${formatDateTime(lead.createdAt)} by ${lead.createdBy.fullName}`],
                ...(lead.closedReason && lead.status === 'CLOSED' ? ([['Closed because', lead.closedReason]] as [string, string][]) : []),
              ]}
            />
            {lead.notes && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-line text-slate-700">{lead.notes}</p>}
          </Card>
          <Card title="Demos">
            {lead.bookings.length === 0 ? (
              <EmptyState title="No demos booked" />
            ) : (
              <ul className="space-y-3">
                {lead.bookings.map((b) => (
                  <li key={b.id} className="rounded-lg p-3 text-sm ring-1 ring-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/demos/${b.slot.id}`} className="font-medium text-brand-700 hover:underline">
                        {formatInZone(b.slot.scheduledStartAt, b.slot.timezone)}
                      </Link>
                      <Badge tone={b.status === 'ATTENDED' ? 'success' : b.status === 'BOOKED' ? 'brand' : 'neutral'}>{labelize(b.status)}</Badge>
                    </div>
                    <p className="text-slate-500">{b.slot.skill} · {b.slot.mainTeacher}</p>
                    {b.cancelReason && <p className="text-xs text-slate-500">Cancelled: {b.cancelReason}</p>}
                    {b.evaluation && (
                      <div className="mt-2 rounded-md bg-slate-50 p-2">
                        <p className="font-medium">Evaluation: {labelize(b.evaluation.evaluationStatus)}</p>
                        <p className="text-slate-600">Level: {b.evaluation.skillLevel}</p>
                        <p className="text-slate-600">{b.evaluation.recommendation}</p>
                        {b.evaluation.recommendedSubTeacher && <p className="text-slate-600">Recommended teacher: {b.evaluation.recommendedSubTeacher.fullName}</p>}
                      </div>
                    )}
                    {b.status === 'BOOKED' && (
                      <Button variant="ghost" className="mt-2 px-2 py-1 text-red-600" onClick={() => setCancelBooking(b.id)}>Cancel booking</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Status history">
            <ol className="space-y-2 text-sm">
              {lead.statusHistory.map((h) => (
                <li key={h.id} className="text-slate-600">
                  <span className="text-slate-400">{formatDateTime(h.createdAt)}</span> · {h.fromStatus ? `${labelize(h.fromStatus)} → ` : ''}
                  <span className="font-medium">{labelize(h.toStatus)}</span> by {h.changedBy.fullName}
                  {h.reason && <span className="text-slate-500"> — {h.reason}</span>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div className="lg:col-span-3"><InteractionsCard lead={lead} /></div>
      </div>

      <LeadFormModal lead={lead} open={editing} onClose={() => setEditing(false)} />
      <BookDemoModal lead={lead} open={booking} onClose={() => setBooking(false)} />
      {converting && <ConvertLeadModal lead={lead} open onClose={() => setConverting(false)} />}
      <ConfirmDialog
        open={!!statusTo}
        title={statusTo === 'CLOSED' ? 'Close lead' : `Change status to ${statusTo ? labelize(statusTo) : ''}`}
        tone={statusTo === 'CLOSED' ? 'danger' : 'primary'}
        confirmLabel="Confirm"
        reason={statusTo === 'CLOSED' ? 'required' : 'optional'}
        message={statusTo === 'CLOSED' ? 'The lead stays on record and can be reopened later.' : 'The change is recorded in the status history.'}
        onClose={() => setStatusTo(null)}
        onConfirm={async (reason) => {
          await leadsService.setStatus(lead.id, { status: statusTo!, ...(reason ? { reason } : {}) });
          await refresh();
        }}
      />
      <ConfirmDialog
        open={!!cancelBooking}
        title="Cancel demo booking"
        confirmLabel="Cancel booking"
        reason="required"
        message="The booking is kept in history as cancelled; the place in the slot is released."
        onClose={() => setCancelBooking(null)}
        onConfirm={async (reason) => {
          await demosService.updateBooking(cancelBooking!, { status: 'CANCELLED', reason });
          await refresh();
          await queryClient.invalidateQueries({ queryKey: ['demo-slots'] });
        }}
      />
    </>
  );
}
