import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { attendanceService } from '@/services/finance.service';
import { ATTENDANCE_STATUSES, type AttendanceRow, type AttendanceStatus, type CorrectionInput, type CorrectionResult } from '@/types/finance';
import { getErrorMessage } from '@/utils/errors';
import { labelize } from '@/utils/format';

/**
 * Post-finalization correction (Admin): preview the ledger effect, then apply. A previous
 * charge is reversed on the ORIGINAL package; units never move to a newer package.
 */
export function CorrectionModal({ row, onClose }: { row: AttendanceRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AttendanceStatus>(row.status === 'ATTENDED' ? 'TEACHER_CANCELLED' : 'ATTENDED');
  const [notifiedAt, setNotifiedAt] = useState('');
  const [override, setOverride] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<CorrectionResult | null>(null);

  const input = (): CorrectionInput => ({
    status,
    reason: reason.trim(),
    ...(status === 'STUDENT_CANCELLED' && notifiedAt ? { notifiedAt: new Date(notifiedAt).toISOString() } : {}),
    ...(override !== '' ? { chargeUnits: Number(override) } : {}),
  });
  const check = useMutation({ mutationFn: () => attendanceService.correctionPreview(row.id, input()), onSuccess: setPreview });
  const apply = useMutation({
    mutationFn: () => attendanceService.correct(row.id, input()),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['attendance'] }), qc.invalidateQueries({ queryKey: ['packages'] })]);
      onClose();
    },
  });
  const changed = () => setPreview(null);
  const valid = reason.trim().length >= 3;

  return (
    <Modal open onClose={onClose} title={`Correct attendance · ${row.studentName}`}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Currently <span className="font-medium">{labelize(row.status)}</span>, charged <span className="font-medium">{row.chargeUnits ?? 0}</span> unit(s){row.chargedPackage ? ` from ${row.chargedPackage.code}` : ''}.</p>
        {(check.isError || apply.isError) && <Alert tone="error">{getErrorMessage(check.error ?? apply.error)}</Alert>}
        <SelectField label="Correct status" value={status} onChange={(e) => { setStatus(e.target.value as AttendanceStatus); changed(); }} options={ATTENDANCE_STATUSES.filter((s) => s !== 'UNMARKED').map((s) => ({ value: s, label: labelize(s) }))} />
        {status === 'STUDENT_CANCELLED' && (
          <TextField label="When the student notified (optional)" type="datetime-local" value={notifiedAt} onChange={(e) => { setNotifiedAt(e.target.value); changed(); }} hint="Determines on-time vs late using the policy snapshotted at finalization." />
        )}
        <TextField label="Override units (optional)" type="number" min={0} value={override} onChange={(e) => { setOverride(e.target.value); changed(); }} hint="Leave blank to apply the original policy." />
        <TextAreaField label="Reason (recorded permanently)" value={reason} onChange={(e) => { setReason(e.target.value); changed(); }} maxLength={500} />
        {preview && (
          <Alert tone="info" title="Ledger effect">
            <ul className="list-disc pl-4">
              {preview.ledger.reversalUnits > 0 && <li>Reverse {preview.ledger.reversalUnits} unit(s) on the original package</li>}
              {preview.ledger.replacementUnits > 0 && <li>Consume {preview.ledger.replacementUnits} unit(s){preview.previous.packageId && preview.next.packageId === preview.previous.packageId ? ' from the original package' : ''}</li>}
              {preview.ledger.reversalUnits === 0 && preview.ledger.replacementUnits === 0 && <li>No units change</li>}
              {preview.next.cancellationTiming && <li>Cancellation counts as {labelize(preview.next.cancellationTiming)}</li>}
              {preview.packageEffects.map((e) => <li key={e.packageId}>Package {e.effect}</li>)}
            </ul>
          </Alert>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {!preview ? (
            <Button onClick={() => check.mutate()} loading={check.isPending} disabled={!valid}>Preview</Button>
          ) : (
            <Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={!valid}>Apply correction</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
