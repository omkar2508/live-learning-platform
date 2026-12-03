import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { inputClass, TextField } from '@/components/ui/TextField';
import { usersService, type CreateUserPayload } from '@/services/users.service';
import { GUARDIAN_RELATIONSHIPS } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { ROLE_LABELS } from '@/utils/roles';
import { createUserFormSchema, isMinorDob, type CreateUserForm } from '@/validations/user.schemas';
import { TemporaryPasswordNotice } from './TemporaryPasswordNotice';

const DEFAULTS: CreateUserForm = {
  fullName: '',
  phone: '',
  email: '',
  emailVerified: false,
  role: 'STUDENT',
  qualification: '',
  dateOfBirth: '',
  guardianName: '',
  guardianRelationship: undefined,
  guardianPhone: '',
  guardianConsent: false,
  emergencyName: '',
  emergencyRelationship: '',
  emergencyPhone: '',
};

function toPayload(v: CreateUserForm): CreateUserPayload {
  const payload: CreateUserPayload = {
    fullName: v.fullName,
    phone: v.phone,
    email: v.email || null,
    emailVerified: v.emailVerified,
    roles: [v.role],
  };
  if (v.role === 'MAIN_TEACHER' || v.role === 'SUB_TEACHER') {
    payload.teacherProfile = { qualification: v.qualification || null };
  }
  if (v.role === 'STUDENT') {
    const hasGuardian = !!(v.guardianName && v.guardianRelationship && v.guardianPhone);
    payload.studentProfile = {
      dateOfBirth: v.dateOfBirth!,
      guardians: hasGuardian
        ? [
            {
              name: v.guardianName!,
              relationship: v.guardianRelationship!,
              phone: v.guardianPhone!,
              consent: { consentGiven: v.guardianConsent, method: 'IN_PERSON' },
            },
          ]
        : [],
      emergencyContacts: [{ name: v.emergencyName!, relationship: v.emergencyRelationship!, phone: v.emergencyPhone! }],
    };
  }
  return payload;
}

export function CreateUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<{ name: string; password: string } | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<CreateUserForm>({ resolver: zodResolver(createUserFormSchema), defaultValues: DEFAULTS });

  const create = useMutation({
    mutationFn: (values: CreateUserForm) => usersService.create(toPayload(values)),
    onSuccess: ({ user, temporaryPassword }) => {
      setCreated({ name: user.fullName, password: temporaryPassword });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });

  const role = watch('role');
  const dob = watch('dateOfBirth');
  const minor = role === 'STUDENT' && !!dob && isMinorDob(dob);

  const close = () => {
    reset(DEFAULTS);
    create.reset();
    setCreated(null);
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title={created ? 'User created' : 'Create user'} size="lg">
      {created ? (
        <div className="space-y-4">
          <TemporaryPasswordNotice name={created.name} password={created.password} />
          <div className="flex justify-end">
            <Button onClick={close}>Done</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="space-y-5">
          {create.isError && <Alert tone="error">{getErrorMessage(create.error)}</Alert>}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full name" error={errors.fullName?.message} {...register('fullName')} />
            <TextField label="Phone number" type="tel" error={errors.phone?.message} {...register('phone')} />
            <TextField label="Email (optional)" type="email" error={errors.email?.message} {...register('email')} />
            <div>
              <label htmlFor="role" className="mb-1.5 block text-sm font-medium text-slate-700">
                Role
              </label>
              <select id="role" className={inputClass(!!errors.role)} {...register('role')}>
                {(['STUDENT', 'SUB_TEACHER', 'MAIN_TEACHER', 'ADMIN'] as const).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300" {...register('emailVerified')} />
            <span>
              I have confirmed this email belongs to the user (enables email password reset).
              {errors.emailVerified && <span className="block text-red-600">{errors.emailVerified.message}</span>}
            </span>
          </label>

          {(role === 'MAIN_TEACHER' || role === 'SUB_TEACHER') && (
            <TextField label="Qualification (optional)" error={errors.qualification?.message} {...register('qualification')} />
          )}

          {role === 'STUDENT' && (
            <>
              <TextField
                label="Date of birth"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                error={errors.dateOfBirth?.message}
                {...register('dateOfBirth')}
              />

              <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
                <legend className="px-1 text-sm font-semibold text-slate-700">Emergency contact</legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <TextField label="Name" error={errors.emergencyName?.message} {...register('emergencyName')} />
                  <TextField label="Relationship" error={errors.emergencyRelationship?.message} {...register('emergencyRelationship')} />
                  <TextField label="Phone" type="tel" error={errors.emergencyPhone?.message} {...register('emergencyPhone')} />
                </div>
              </fieldset>

              <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
                <legend className="px-1 text-sm font-semibold text-slate-700">
                  Guardian {minor ? <span className="text-red-600">(required — student is under 18)</span> : '(optional)'}
                </legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <TextField label="Name" error={errors.guardianName?.message} {...register('guardianName')} />
                  <div>
                    <label htmlFor="guardianRelationship" className="mb-1.5 block text-sm font-medium text-slate-700">
                      Relationship
                    </label>
                    <select
                      id="guardianRelationship"
                      className={inputClass(!!errors.guardianRelationship)}
                      {...register('guardianRelationship', { setValueAs: (v) => (v === '' ? undefined : v) })}
                    >
                      <option value="">Select…</option>
                      {GUARDIAN_RELATIONSHIPS.map((r) => (
                        <option key={r} value={r}>
                          {r.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                        </option>
                      ))}
                    </select>
                    {errors.guardianRelationship && (
                      <p className="mt-1.5 text-sm text-red-600">{errors.guardianRelationship.message}</p>
                    )}
                  </div>
                  <TextField label="Phone" type="tel" error={errors.guardianPhone?.message} {...register('guardianPhone')} />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input type="checkbox" className="size-4 rounded border-slate-300" {...register('guardianConsent')} />
                  Guardian has given consent (recorded in person)
                </label>
              </fieldset>
            </>
          )}

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create user
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
