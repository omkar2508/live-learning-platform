import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { existingUserConflict, ExistingUserPrompt } from '@/components/ExistingUserPrompt';
import { SkillPicker } from '@/components/SkillPicker';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextField } from '@/components/ui/TextField';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import { teachersService, type CreateTeacherPayload } from '@/services/academy.service';
import type { TeacherDetail } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { teacherFormSchema, type TeacherForm } from '@/validations/academy.schemas';

const TYPE_OPTIONS = [
  { value: 'SUB_TEACHER', label: 'Sub-Teacher' },
  { value: 'MAIN_TEACHER', label: 'Main Teacher (elevated academic permissions)' },
];

const nullable = (v: string) => (v.trim() === '' ? null : v.trim());

/** Create (with skills + credentials) or edit (identity, type, qualification) a teacher. */
export function TeacherFormModal({ teacher, open, onClose }: { teacher?: TeacherDetail; open: boolean; onClose: () => void }) {
  const editing = !!teacher;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [created, setCreated] = useState<{ teacher: TeacherDetail; temporaryPassword: string | null } | null>(null);
  const [lastPayload, setLastPayload] = useState<CreateTeacherPayload | null>(null);

  const defaults: TeacherForm = {
    fullName: teacher?.fullName ?? '',
    phone: teacher?.phone ?? '',
    email: teacher?.email ?? '',
    emailVerified: teacher?.emailVerified ?? false,
    teacherType: teacher?.teacherType ?? 'SUB_TEACHER',
    qualification: teacher?.qualification ?? '',
    skillIds: [],
  };
  const { register, handleSubmit, control, reset, setError, formState: { errors, isDirty } } = useForm<TeacherForm>({
    resolver: zodResolver(teacherFormSchema),
    values: defaults,
  });

  const create = useMutation({
    mutationFn: (payload: CreateTeacherPayload) => teachersService.create(payload),
    onSuccess: (data) => {
      setCreated({ teacher: data.teacher, temporaryPassword: data.temporaryPassword });
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
    },
  });
  const update = useMutation({
    mutationFn: (v: TeacherForm) =>
      teachersService.update(teacher!.id, {
        fullName: v.fullName,
        phone: v.phone,
        email: nullable(v.email),
        emailVerified: v.emailVerified,
        teacherType: v.teacherType,
        qualification: nullable(v.qualification),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(['teachers', 'detail', teacher!.id], data);
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      close();
    },
  });

  const mutation = editing ? update : create;
  const conflict = existingUserConflict(create.error);

  const submit = handleSubmit((v) => {
    if (editing) return update.mutate(v);
    if (v.skillIds.length === 0) {
      setError('skillIds', { message: 'Select at least one teaching skill' });
      return;
    }
    const payload: CreateTeacherPayload = {
      fullName: v.fullName,
      phone: v.phone,
      email: nullable(v.email),
      emailVerified: v.emailVerified,
      teacherType: v.teacherType,
      qualification: nullable(v.qualification),
      skillIds: v.skillIds,
    };
    setLastPayload(payload);
    create.mutate(payload);
  });

  const close = () => {
    reset(defaults);
    create.reset();
    update.reset();
    setCreated(null);
    setLastPayload(null);
    onClose();
  };

  if (created) {
    return (
      <Modal open={open} onClose={close} title="Teacher created">
        <div className="space-y-4">
          {created.temporaryPassword ? (
            <TemporaryPasswordNotice name={created.teacher.fullName} password={created.temporaryPassword} />
          ) : (
            <Alert tone="success">
              A teacher profile was added to {created.teacher.fullName}&apos;s existing account. They sign in with their current password.
            </Alert>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
            <Button
              onClick={() => {
                const id = created.teacher.id;
                close();
                navigate(`/teachers/${id}`);
              }}
            >
              View teacher
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={close} title={editing ? 'Edit teacher' : 'New teacher'} size="lg">
      <form onSubmit={submit} noValidate className="space-y-5">
        {conflict && lastPayload ? (
          <ExistingUserPrompt
            conflict={conflict}
            profileLabel="teacher"
            loading={create.isPending}
            onConfirm={() => create.mutate({ ...lastPayload, existingUserId: conflict.userId })}
          />
        ) : (
          mutation.isError && <Alert tone="error">{getErrorMessage(mutation.error)}</Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Full name" error={errors.fullName?.message} {...register('fullName')} />
          <TextField label="Phone number (login)" type="tel" error={errors.phone?.message} {...register('phone')} />
          <TextField label="Email (optional)" type="email" error={errors.email?.message} {...register('email')} />
          <SelectField label="Teacher type" options={TYPE_OPTIONS} error={errors.teacherType?.message} {...register('teacherType')} />
          <TextField label="Qualification (optional)" className="sm:col-span-2" error={errors.qualification?.message} {...register('qualification')} />
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-600">
          <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300" {...register('emailVerified')} />
          <span>
            I have confirmed this email belongs to the teacher (enables email password reset).
            {errors.emailVerified && <span className="block text-red-600">{errors.emailVerified.message}</span>}
          </span>
        </label>
        {!editing && (
          <Controller
            control={control}
            name="skillIds"
            render={({ field }) => (
              <SkillPicker label="Teaching skills" value={field.value} onChange={field.onChange} error={errors.skillIds?.message} />
            )}
          />
        )}
        {editing && <p className="text-xs text-slate-500">Teaching skills are managed on the teacher&apos;s profile.</p>}
        <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending && !conflict} disabled={editing && !isDirty}>
            {editing ? 'Save changes' : 'Create teacher'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
