import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { PageHeader } from '@/components/PageHeader';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { TextField } from '@/components/ui/TextField';
import { useSkills } from '@/hooks/useSkills';
import { skillsService } from '@/services/academy.service';
import type { Skill } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize } from '@/utils/format';
import { skillFormSchema, type SkillForm } from '@/validations/academy.schemas';

function SkillModal({ skill, open, onClose }: { skill: Skill | null; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { register, handleSubmit, formState: { errors } } = useForm<SkillForm>({
    resolver: zodResolver(skillFormSchema),
    values: { name: skill?.name ?? '', description: skill?.description ?? '' },
  });
  const save = useMutation({
    mutationFn: (v: SkillForm) => {
      const input = { name: v.name, description: v.description || null };
      return skill ? skillsService.update(skill.id, input) : skillsService.create(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['skills'] });
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title={skill ? 'Edit skill' : 'New skill'}>
      <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-4">
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <TextField label="Name" error={errors.name?.message} {...register('name')} />
        <TextAreaField label="Description (optional)" error={errors.description?.message} {...register('description')} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{skill ? 'Save' : 'Create skill'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function SkillsPage() {
  const queryClient = useQueryClient();
  const skills = useSkills();
  const [editing, setEditing] = useState<Skill | null | 'new'>(null);
  const [toggling, setToggling] = useState<Skill | null>(null);

  return (
    <>
      <PageHeader
        title="Skills"
        description="The catalog of skills students can enroll in and teachers can teach."
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" /> New skill</Button>}
      />
      <Card>
        {skills.isPending ? (
          <LoadingState label="Loading skills…" />
        ) : skills.isError ? (
          <ErrorState message={getErrorMessage(skills.error)} onRetry={() => skills.refetch()} />
        ) : skills.data.length === 0 ? (
          <EmptyState icon={<BookOpen className="size-6" />} title="No skills yet" description="Create the first skill to start enrolling students." />
        ) : (
          <DataTable
            rows={skills.data}
            rowKey={(s) => s.id}
            columns={[
              {
                key: 'name',
                header: 'Skill',
                cell: (s) => (
                  <div>
                    <p className="font-medium text-slate-900">{s.name}</p>
                    {s.description && <p className="text-xs text-slate-500">{s.description}</p>}
                  </div>
                ),
              },
              { key: 'status', header: 'Status', cell: (s) => <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>{labelize(s.status)}</Badge> },
              { key: 'enrollments', header: 'Active enrollments', cell: (s) => s.activeEnrollments ?? 0 },
              { key: 'teachers', header: 'Qualified teachers', cell: (s) => s.qualifiedTeachers ?? 0 },
              { key: 'created', header: 'Created', cell: (s) => formatDate(s.createdAt) },
              {
                key: 'actions',
                header: 'Actions',
                className: 'text-right',
                cell: (s) => (
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setEditing(s)}>Edit</Button>
                    <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => setToggling(s)}>
                      {s.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      {editing && <SkillModal skill={editing === 'new' ? null : editing} open onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!toggling}
        title={toggling?.status === 'ACTIVE' ? 'Deactivate skill' : 'Activate skill'}
        tone={toggling?.status === 'ACTIVE' ? 'danger' : 'primary'}
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        reason="optional"
        message={
          toggling?.status === 'ACTIVE'
            ? `${toggling?.name} will no longer accept new enrollments or teacher qualifications. Existing enrollments, assignments and history are kept.`
            : `${toggling?.name} will be available for new enrollments again.`
        }
        onClose={() => setToggling(null)}
        onConfirm={async (reason) => {
          await skillsService.setStatus(toggling!.id, { status: toggling!.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason: reason || undefined });
          await queryClient.invalidateQueries({ queryKey: ['skills'] });
        }}
      />
    </>
  );
}
