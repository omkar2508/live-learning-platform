import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, type FieldError, type UseFormRegisterReturn } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { existingUserConflict, ExistingUserPrompt } from '@/components/ExistingUserPrompt';
import { SkillPicker } from '@/components/SkillPicker';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextField } from '@/components/ui/TextField';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import { studentsService, type CreateStudentPayload } from '@/services/academy.service';
import type { StudentDetail } from '@/types/academy';
import { GUARDIAN_RELATIONSHIPS } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { labelize, todayIso } from '@/utils/format';
import {
  studentCreateSchema,
  studentEditSchema,
  type StudentCreateForm,
  type StudentEditForm,
} from '@/validations/academy.schemas';
import { isMinorDob } from '@/validations/user.schemas';

const nullable = (v: string) => (v.trim() === '' ? null : v.trim());

const CREATE_DEFAULTS: StudentCreateForm = {
  fullName: '',
  phone: '',
  email: '',
  emailVerified: false,
  dateOfBirth: '',
  area: '',
  city: '',
  state: '',
  pinCode: '',
  emergencyName: '',
  emergencyRelationship: '',
  emergencyPhone: '',
  guardianName: '',
  guardianRelationship: undefined,
  guardianPhone: '',
  guardianEmail: '',
  guardianConsent: false,
  skillIds: [],
};

type LocationKey = 'area' | 'city' | 'state' | 'pinCode';

function LocationFields({ reg, errors }: { reg: (name: LocationKey) => UseFormRegisterReturn; errors: Partial<Record<LocationKey, FieldError>> }) {
  return (
    <fieldset className="grid gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
      <legend className="px-1 text-sm font-semibold text-slate-700">Address (optional)</legend>
      <TextField label="Area" error={errors.area?.message} {...reg('area')} />
      <TextField label="City" error={errors.city?.message} {...reg('city')} />
      <TextField label="State" error={errors.state?.message} {...reg('state')} />
      <TextField label="PIN code" inputMode="numeric" maxLength={6} error={errors.pinCode?.message} {...reg('pinCode')} />
    </fieldset>
  );
}

/** Create a student (identity + profile + contact + guardian + enrollments in one request). */
export function CreateStudentModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [result, setResult] = useState<{ student: StudentDetail; temporaryPassword: string | null } | null>(null);
  const [lastPayload, setLastPayload] = useState<CreateStudentPayload | null>(null);

  const form = useForm<StudentCreateForm>({ resolver: zodResolver(studentCreateSchema), defaultValues: CREATE_DEFAULTS });
  const { register, handleSubmit, watch, reset, control, formState: { errors } } = form;

  const create = useMutation({
    mutationFn: (payload: CreateStudentPayload) => studentsService.create(payload),
    onSuccess: (data) => {
      setResult({ student: data.student, temporaryPassword: data.temporaryPassword });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
    },
  });

  const dob = watch('dateOfBirth');
  const minor = !!dob && isMinorDob(dob);
  const conflict = existingUserConflict(create.error);

  const submit = handleSubmit((v) => {
    const hasGuardian = !!(v.guardianName && v.guardianRelationship && v.guardianPhone);
    const payload: CreateStudentPayload = {
      fullName: v.fullName,
      phone: v.phone,
      email: nullable(v.email),
      emailVerified: v.emailVerified,
      dateOfBirth: v.dateOfBirth,
      area: nullable(v.area),
      city: nullable(v.city),
      state: nullable(v.state),
      pinCode: nullable(v.pinCode),
      emergencyContacts: [{ name: v.emergencyName, relationship: v.emergencyRelationship, phone: v.emergencyPhone }],
      guardians: hasGuardian
        ? [
            {
              name: v.guardianName,
              relationship: v.guardianRelationship!,
              phone: v.guardianPhone,
              email: nullable(v.guardianEmail),
              consent: { consentGiven: v.guardianConsent, method: 'IN_PERSON' },
            },
          ]
        : [],
      skillIds: v.skillIds,
    };
    setLastPayload(payload);
    create.mutate(payload);
  });

  const close = () => {
    reset(CREATE_DEFAULTS);
    create.reset();
    setResult(null);
    setLastPayload(null);
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title={result ? 'Student created' : 'New student'} size="lg">
      {result ? (
        <div className="space-y-4">
          {result.temporaryPassword ? (
            <TemporaryPasswordNotice name={result.student.fullName} password={result.temporaryPassword} />
          ) : (
            <Alert tone="success">
              A student profile was added to {result.student.fullName}&apos;s existing account. They sign in with their current password.
            </Alert>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
            <Button
              onClick={() => {
                const id = result.student.id;
                close();
                navigate(`/students/${id}`);
              }}
            >
              View student
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-5">
          {conflict && lastPayload ? (
            <ExistingUserPrompt
              conflict={conflict}
              profileLabel="student"
              loading={create.isPending}
              onConfirm={() => create.mutate({ ...lastPayload, existingUserId: conflict.userId })}
            />
          ) : (
            create.isError && <Alert tone="error">{getErrorMessage(create.error)}</Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full name" error={errors.fullName?.message} {...register('fullName')} />
            <TextField label="Phone number" type="tel" error={errors.phone?.message} {...register('phone')} />
            <TextField label="Date of birth" type="date" max={todayIso()} error={errors.dateOfBirth?.message} {...register('dateOfBirth')} />
            <TextField label="Email (optional)" type="email" error={errors.email?.message} {...register('email')} />
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300" {...register('emailVerified')} />
            <span>
              I have confirmed this email belongs to the student (enables email password reset).
              {errors.emailVerified && <span className="block text-red-600">{errors.emailVerified.message}</span>}
            </span>
          </label>

          <LocationFields reg={(n) => register(n)} errors={errors} />

          <fieldset className="grid gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-3">
            <legend className="px-1 text-sm font-semibold text-slate-700">Emergency contact (required)</legend>
            <TextField label="Name" error={errors.emergencyName?.message} {...register('emergencyName')} />
            <TextField label="Relationship" error={errors.emergencyRelationship?.message} {...register('emergencyRelationship')} />
            <TextField label="Phone" type="tel" error={errors.emergencyPhone?.message} {...register('emergencyPhone')} />
          </fieldset>

          <fieldset className="space-y-4 rounded-lg border border-slate-200 p-4">
            <legend className="px-1 text-sm font-semibold text-slate-700">
              Guardian {minor ? <span className="text-red-600">(required — student is under 18)</span> : '(optional)'}
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Name" error={errors.guardianName?.message} {...register('guardianName')} />
              <SelectField
                label="Relationship"
                placeholder="Select…"
                options={GUARDIAN_RELATIONSHIPS.map((r) => ({ value: r, label: labelize(r) }))}
                error={errors.guardianRelationship?.message}
                {...register('guardianRelationship', { setValueAs: (v: string) => (v === '' ? undefined : v) })}
              />
              <TextField label="Phone" type="tel" error={errors.guardianPhone?.message} {...register('guardianPhone')} />
              <TextField label="Email (optional)" type="email" error={errors.guardianEmail?.message} {...register('guardianEmail')} />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" className="size-4 rounded border-slate-300" {...register('guardianConsent')} />
              Guardian has given consent (recorded in person)
            </label>
          </fieldset>

          <Controller
            control={control}
            name="skillIds"
            render={({ field }) => (
              <SkillPicker label="Enroll in skills (optional)" value={field.value} onChange={field.onChange} hint="More skills can be added later." />
            )}
          />

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending && !conflict}>
              Create student
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** Edit identity, date of birth and address. Contacts, guardians and enrollments have their own tabs. */
export function EditStudentModal({ student, open, onClose }: { student: StudentDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { register, handleSubmit, formState: { errors, isDirty } } = useForm<StudentEditForm>({
    resolver: zodResolver(studentEditSchema),
    values: {
      fullName: student.fullName,
      phone: student.phone,
      email: student.email ?? '',
      emailVerified: !!student.emailVerified,
      dateOfBirth: student.dateOfBirth,
      area: student.location?.area ?? '',
      city: student.location?.city ?? '',
      state: student.location?.state ?? '',
      pinCode: student.location?.pinCode ?? '',
    },
  });

  const update = useMutation({
    mutationFn: (v: StudentEditForm) =>
      studentsService.update(student.id, {
        fullName: v.fullName,
        phone: v.phone,
        email: nullable(v.email),
        emailVerified: v.emailVerified,
        dateOfBirth: v.dateOfBirth,
        area: nullable(v.area),
        city: nullable(v.city),
        state: nullable(v.state),
        pinCode: nullable(v.pinCode),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(['students', 'detail', student.id], data);
      void queryClient.invalidateQueries({ queryKey: ['students', 'list'] });
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={() => { update.reset(); onClose(); }} title="Edit student" size="lg">
      <form onSubmit={handleSubmit((v) => update.mutate(v))} noValidate className="space-y-5">
        {update.isError && <Alert tone="error">{getErrorMessage(update.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Full name" error={errors.fullName?.message} {...register('fullName')} />
          <TextField label="Phone number (login)" type="tel" error={errors.phone?.message} {...register('phone')} />
          <TextField label="Date of birth" type="date" max={todayIso()} error={errors.dateOfBirth?.message} {...register('dateOfBirth')} />
          <TextField label="Email" type="email" error={errors.email?.message} {...register('email')} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="size-4 rounded border-slate-300" {...register('emailVerified')} />
          Email verified by administrator
        </label>
        {errors.emailVerified && <p className="text-sm text-red-600">{errors.emailVerified.message}</p>}
        <LocationFields reg={(n) => register(n)} errors={errors} />
        <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={update.isPending} disabled={!isDirty}>
            Save changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}
