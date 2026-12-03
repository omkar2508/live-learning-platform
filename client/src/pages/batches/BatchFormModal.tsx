import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { useSkills } from '@/hooks/useSkills';
import { teachersService } from '@/services/academy.service';
import { batchesService, type ScheduleInput } from '@/services/operations.service';
import type { BatchDetail } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { todayIso } from '@/utils/format';
import { SCHOOL_TIMEZONE, WEEKDAYS } from '@/utils/time';

export function useQualifiedTeachers(skillId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['teachers', 'qualified', skillId],
    queryFn: () => teachersService.list({ skillId, status: 'ACTIVE', pageSize: 100 }),
    enabled: enabled && !!skillId,
  });
}

export function ScheduleRow({ value, onChange, onRemove }: { value: ScheduleInput; onChange: (v: ScheduleInput) => void; onRemove?: () => void }) {
  return (
    <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
      <SelectField label="Day" options={WEEKDAYS.map((w) => ({ value: String(w.value), label: w.label }))} value={String(value.dayOfWeek)} onChange={(e) => onChange({ ...value, dayOfWeek: Number(e.target.value) })} />
      <TextField label={`Start (${value.timezone ?? SCHOOL_TIMEZONE})`} type="time" value={value.startTime} onChange={(e) => onChange({ ...value, startTime: e.target.value })} />
      <SelectField
        label="Duration"
        hint="V1 classes are 60 or 120 minutes."
        options={[{ value: '60', label: '60 minutes' }, { value: '120', label: '120 minutes' }]}
        value={String(value.durationMinutes)}
        onChange={(e) => onChange({ ...value, durationMinutes: Number(e.target.value) as 60 | 120 })}
      />
      {onRemove ? (
        <Button variant="ghost" className="mb-0.5 px-2.5 text-red-600" aria-label="Remove schedule" onClick={onRemove}><Trash2 className="size-4" /></Button>
      ) : (
        <span />
      )}
    </div>
  );
}

/** Create a batch (with its first weekly schedule) or edit an existing one. */
export function BatchFormModal({ batch, open, onClose, onCreated }: { batch?: BatchDetail; open: boolean; onClose: () => void; onCreated?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const skills = useSkills('ACTIVE');
  const [form, setForm] = useState({
    name: batch?.name ?? '',
    skillId: batch?.skill.id ?? '',
    primaryTeacherProfileId: batch?.primaryTeacher.teacherProfileId ?? '',
    startDate: batch?.startDate ?? '',
    endDate: batch?.endDate ?? '',
    description: batch?.description ?? '',
  });
  const [schedules, setSchedules] = useState<ScheduleInput[]>([{ dayOfWeek: 6, startTime: '10:00', durationMinutes: 60, timezone: SCHOOL_TIMEZONE }]);
  const [reason, setReason] = useState('');
  const teachers = useQualifiedTeachers(form.skillId, open);
  const set = <K extends keyof typeof form>(k: K, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = useMutation({
    mutationFn: async () => {
      if (batch) {
        return batchesService.update(batch.id, {
          ...(form.name !== batch.name ? { name: form.name } : {}),
          ...(form.description !== (batch.description ?? '') ? { description: form.description || null } : {}),
          ...(form.startDate !== batch.startDate ? { startDate: form.startDate } : {}),
          ...(form.endDate !== batch.endDate ? { endDate: form.endDate } : {}),
          ...(form.primaryTeacherProfileId !== batch.primaryTeacher.teacherProfileId ? { primaryTeacherProfileId: form.primaryTeacherProfileId } : {}),
          ...(reason ? { reason } : {}),
        });
      }
      return batchesService.create({ ...form, description: form.description || undefined, schedules });
    },
    onSuccess: async (b) => {
      await queryClient.invalidateQueries({ queryKey: ['batches'] });
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onClose();
      if (!batch) onCreated?.(b.id);
    },
  });

  const teacherChanged = batch && form.primaryTeacherProfileId !== batch.primaryTeacher.teacherProfileId;

  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title={batch ? 'Edit batch' : 'New batch'} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Batch name" value={form.name} onChange={(e) => set('name', e.target.value)} />
          <SelectField label="Skill" placeholder="Select…" disabled={!!batch} options={(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))} value={form.skillId} onChange={(e) => { set('skillId', e.target.value); set('primaryTeacherProfileId', ''); }} />
          <SelectField
            label="Primary teacher"
            placeholder={form.skillId ? 'Select…' : 'Select a skill first'}
            hint="Only active teachers qualified for the skill."
            options={(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))}
            value={form.primaryTeacherProfileId}
            onChange={(e) => set('primaryTeacherProfileId', e.target.value)}
          />
          <div />
          <TextField label="Start date" type="date" disabled={!!batch && batch.status !== 'UPCOMING'} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          <TextField label="End date (required)" type="date" min={form.startDate || todayIso()} value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </div>
        <TextAreaField label="Description (optional)" value={form.description} onChange={(e) => set('description', e.target.value)} />
        {teacherChanged && <Alert tone="warning">Future sessions without a substitute move to the new primary teacher. Past sessions keep their teacher.</Alert>}
        {batch && <TextField label="Reason for the change (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />}
        {!batch && (
          <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
            <legend className="px-1 text-sm font-semibold text-slate-700">Weekly schedule</legend>
            {schedules.map((s, i) => (
              <ScheduleRow
                key={i}
                value={s}
                onChange={(v) => setSchedules((list) => list.map((x, j) => (j === i ? v : x)))}
                {...(schedules.length > 1 ? { onRemove: () => setSchedules((list) => list.filter((_, j) => j !== i)) } : {})}
              />
            ))}
            {schedules.length < 7 && (
              <Button variant="secondary" onClick={() => setSchedules((l) => [...l, { dayOfWeek: 7, startTime: '10:00', durationMinutes: 60, timezone: SCHOOL_TIMEZONE }])}>
                <Plus className="size-4" /> Add another day
              </Button>
            )}
            <p className="text-xs text-slate-500">Class sessions are generated automatically for the next weeks, never beyond the end date.</p>
          </fieldset>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={!form.name || !form.skillId || !form.primaryTeacherProfileId || !form.startDate || !form.endDate}>
            {batch ? 'Save changes' : 'Create batch'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
