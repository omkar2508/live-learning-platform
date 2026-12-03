import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { useSkills } from '@/hooks/useSkills';
import { teachersService } from '@/services/academy.service';
import { demosService } from '@/services/operations.service';
import type { DemoMode, DemoSlot } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { todayIso } from '@/utils/format';
import { SCHOOL_TIMEZONE } from '@/utils/time';

/** Create or edit a demo slot (Admin). Only Main Teachers qualified for the skill are offered. */
export function DemoSlotModal({ slot, open, onClose }: { slot?: DemoSlot; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const skills = useSkills('ACTIVE');
  const [form, setForm] = useState({
    skillId: slot?.skill.id ?? '',
    mainTeacherProfileId: slot?.mainTeacher.teacherProfileId ?? '',
    date: slot?.localDate ?? '',
    startTime: slot?.localStartTime ?? '17:00',
    durationMinutes: slot?.durationMinutes ?? 60,
    mode: (slot?.mode ?? 'GROUP') as DemoMode,
    capacity: slot?.capacity ?? 5,
    notes: slot?.notes ?? '',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const teachers = useQuery({
    queryKey: ['teachers', 'main', form.skillId],
    queryFn: () => teachersService.list({ skillId: form.skillId, teacherType: 'MAIN_TEACHER', status: 'ACTIVE', pageSize: 100 }),
    enabled: open && !!form.skillId,
  });

  const save = useMutation({
    mutationFn: () => {
      const input = {
        ...form,
        capacity: form.mode === 'ONE_TO_ONE' ? 1 : Number(form.capacity),
        durationMinutes: Number(form.durationMinutes),
        notes: form.notes || null,
        timezone: slot?.timezone ?? SCHOOL_TIMEZONE,
      };
      return slot ? demosService.updateSlot(slot.id, input) : demosService.createSlot(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['demo-slots'] });
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title={slot ? 'Edit demo slot' : 'New demo slot'} size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Skill" placeholder="Select…" options={(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))} value={form.skillId} onChange={(e) => { set('skillId', e.target.value); set('mainTeacherProfileId', ''); }} />
          <SelectField
            label="Main Teacher"
            placeholder={form.skillId ? 'Select…' : 'Select a skill first'}
            hint="Only active Main Teachers qualified for the skill."
            options={(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: t.fullName }))}
            value={form.mainTeacherProfileId}
            onChange={(e) => set('mainTeacherProfileId', e.target.value)}
          />
          <TextField label="Date" type="date" min={todayIso()} value={form.date} onChange={(e) => set('date', e.target.value)} />
          <TextField label={`Start time (${slot?.timezone ?? SCHOOL_TIMEZONE})`} type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
          <SelectField
            label="Duration"
            options={[30, 45, 60, 90, 120].map((m) => ({ value: String(m), label: `${m} minutes` }))}
            value={String(form.durationMinutes)}
            onChange={(e) => set('durationMinutes', Number(e.target.value))}
          />
          <SelectField
            label="Mode"
            options={[{ value: 'GROUP', label: 'Group' }, { value: 'ONE_TO_ONE', label: 'One-to-one' }]}
            value={form.mode}
            onChange={(e) => { set('mode', e.target.value as DemoMode); if (e.target.value === 'ONE_TO_ONE') set('capacity', 1); }}
          />
          <TextField
            label="Capacity"
            type="number"
            min={1}
            max={50}
            disabled={form.mode === 'ONE_TO_ONE'}
            hint={form.mode === 'ONE_TO_ONE' ? 'One-to-one demos have exactly one place.' : undefined}
            value={form.mode === 'ONE_TO_ONE' ? 1 : form.capacity}
            onChange={(e) => set('capacity', Number(e.target.value))}
          />
        </div>
        <TextAreaField label="Notes (optional)" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={!form.skillId || !form.mainTeacherProfileId || !form.date}>
            {slot ? 'Save changes' : 'Create slot'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
