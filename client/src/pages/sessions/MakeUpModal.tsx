import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextField } from '@/components/ui/TextField';
import { useQualifiedTeachers } from '@/pages/batches/BatchFormModal';
import { batchesService } from '@/services/operations.service';
import type { BatchDetail } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { todayIso } from '@/utils/format';
import { SCHOOL_TIMEZONE } from '@/utils/time';

/** Make-up session with an explicit roster — students are picked one by one, never "the whole batch". */
export function MakeUpModal({ batch, originalSessionId, onClose }: { batch: Pick<BatchDetail, 'id' | 'name' | 'skill' | 'primaryTeacher' | 'startDate' | 'endDate'>; originalSessionId?: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const teachers = useQualifiedTeachers(batch.skill.id);
  const members = useQuery({ queryKey: ['batches', batch.id, 'members', 'active'], queryFn: () => batchesService.members(batch.id, 'active') });
  const [date, setDate] = useState('');
  const [time, setTime] = useState('17:00');
  const [duration, setDuration] = useState<60 | 120>(60);
  const [teacherId, setTeacherId] = useState(batch.primaryTeacher.teacherProfileId);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const create = useMutation({
    mutationFn: () =>
      batchesService.makeUp(batch.id, {
        date,
        startTime: time,
        timezone: SCHOOL_TIMEZONE,
        durationMinutes: duration,
        teacherProfileId: teacherId,
        enrollmentIds: selected,
        ...(originalSessionId ? { originalSessionId } : {}),
        ...(reason ? { reason } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
    },
  });
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return (
    <Modal open onClose={onClose} title={`Make-up session · ${batch.name}`} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        {create.isError && <Alert tone="error">{getErrorMessage(create.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Date" type="date" min={todayIso() > batch.startDate ? todayIso() : batch.startDate} max={batch.endDate} value={date} onChange={(e) => setDate(e.target.value)} />
          <TextField label={`Start time (${SCHOOL_TIMEZONE})`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          <SelectField label="Duration" options={[{ value: '60', label: '60 minutes' }, { value: '120', label: '120 minutes' }]} value={String(duration)} onChange={(e) => setDuration(Number(e.target.value) as 60 | 120)} />
          <SelectField label="Teacher" options={(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))} value={teacherId} onChange={(e) => setTeacherId(e.target.value)} />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700">Students attending ({selected.length} selected)</legend>
          {(members.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">The batch has no current students.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {members.data!.map((m) => (
                <label key={m.id} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-slate-200">
                  <input type="checkbox" className="size-4" checked={selected.includes(m.enrollmentId)} onChange={() => toggle(m.enrollmentId)} />
                  {m.student.fullName}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">The recurring schedule is not changed. Attendance and packages are handled in a later module.</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={create.isPending} disabled={!date || !teacherId || selected.length === 0}>Create make-up</Button>
        </div>
      </form>
    </Modal>
  );
}
