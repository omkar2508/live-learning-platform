import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { useSkills } from '@/hooks/useSkills';
import { leadsService } from '@/services/operations.service';
import type { LeadDetail } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { isoToLocalInput, localInputToIso } from '@/utils/time';
import { phoneField } from '@/validations/auth.schemas';

const schema = z.object({
  fullName: z.string().trim().min(2, 'At least 2 characters').max(120),
  phone: phoneField,
  email: z.union([z.literal(''), z.email('Enter a valid email')]),
  interestedSkillId: z.string().min(1, 'Select a skill'),
  sourceId: z.string().min(1, 'Select a source'),
  notes: z.string().max(2000),
  nextFollowUpAt: z.string(),
});
type Form = z.infer<typeof schema>;

/** Create or edit a lead. Never creates a user or student. */
export function LeadFormModal({ lead, open, onClose, onSaved }: { lead?: LeadDetail; open: boolean; onClose: () => void; onSaved?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const skills = useSkills('ACTIVE');
  const sources = useQuery({ queryKey: ['lead-sources'], queryFn: leadsService.sources });
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    values: {
      fullName: lead?.fullName ?? '',
      phone: lead?.phone ?? '',
      email: lead?.email ?? '',
      interestedSkillId: lead?.interestedSkill.id ?? '',
      sourceId: lead?.source.id ?? '',
      notes: lead?.notes ?? '',
      nextFollowUpAt: isoToLocalInput(lead?.nextFollowUpAt ?? null),
    },
  });

  const save = useMutation({
    mutationFn: (v: Form) => {
      const input = {
        fullName: v.fullName,
        phone: v.phone,
        email: v.email || null,
        interestedSkillId: v.interestedSkillId,
        sourceId: v.sourceId,
        notes: v.notes || null,
        nextFollowUpAt: localInputToIso(v.nextFollowUpAt),
      };
      return lead ? leadsService.update(lead.id, input) : leadsService.create(input);
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
      reset();
      onClose();
      onSaved?.(saved.id);
    },
  });

  const existingLeadId = isAxiosError(save.error) ? (save.error.response?.data as { error?: { details?: { leadId?: string } } })?.error?.details?.leadId : undefined;

  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title={lead ? 'Edit lead' : 'New enquiry'} size="lg">
      <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-4">
        {save.isError && (
          <Alert tone="error">
            {getErrorMessage(save.error)}{' '}
            {existingLeadId && (
              <Link to={`/leads/${existingLeadId}`} onClick={onClose} className="font-semibold underline">
                Open the existing lead
              </Link>
            )}
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Full name" error={errors.fullName?.message} {...register('fullName')} />
          <TextField label="Phone number" type="tel" error={errors.phone?.message} {...register('phone')} />
          <TextField label="Email (optional)" type="email" error={errors.email?.message} {...register('email')} />
          <SelectField
            label="Interested skill"
            placeholder="Select…"
            options={(skills.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            error={errors.interestedSkillId?.message}
            {...register('interestedSkillId')}
          />
          <SelectField
            label="Source"
            placeholder="Select…"
            options={(sources.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            error={errors.sourceId?.message}
            {...register('sourceId')}
          />
          <TextField label="Next follow-up (optional)" type="datetime-local" error={errors.nextFollowUpAt?.message} {...register('nextFollowUpAt')} />
        </div>
        <TextAreaField label="Notes" error={errors.notes?.message} {...register('notes')} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{lead ? 'Save changes' : 'Create lead'}</Button>
        </div>
      </form>
    </Modal>
  );
}
