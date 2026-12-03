import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { PageHeader } from '@/components/PageHeader';
import { ProfileDetails } from '@/components/ProfileDetails';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { useMyProfile, useUpdateMyProfile } from '@/hooks/useProfile';
import type { User } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { profileSchema, type ProfileForm } from '@/validations/user.schemas';

function formValues(u: User): ProfileForm {
  return {
    fullName: u.fullName,
    email: u.email ?? '',
    qualification: u.teacherProfile?.qualification ?? '',
    area: u.studentProfile?.location.area ?? '',
    city: u.studentProfile?.location.city ?? '',
    state: u.studentProfile?.location.state ?? '',
    pinCode: u.studentProfile?.location.pinCode ?? '',
  };
}

function EditProfileForm({ user }: { user: User }) {
  const update = useUpdateMyProfile();
  const [saved, setSaved] = useState(false);
  const isTeacher = !!user.teacherProfile;
  const location = user.studentProfile?.location;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    defaultValues: formValues(user),
  });

  useEffect(() => {
    reset(formValues(user));
  }, [user, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setSaved(false);
    await update.mutateAsync({
      fullName: values.fullName,
      email: values.email || null,
      ...(isTeacher ? { qualification: values.qualification || null } : {}),
      ...(location
        ? { area: values.area || null, city: values.city || null, state: values.state || null, pinCode: values.pinCode || null }
        : {}),
    });
    setSaved(true);
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      {update.isError && <Alert tone="error">{getErrorMessage(update.error)}</Alert>}
      {saved && !isDirty && <Alert tone="success">Profile updated.</Alert>}
      <TextField label="Full name" autoComplete="name" error={errors.fullName?.message} {...register('fullName')} />
      <TextField
        label="Email"
        type="email"
        autoComplete="email"
        hint="Changing your email marks it unverified until the administrator confirms it."
        error={errors.email?.message}
        {...register('email')}
      />
      {isTeacher && <TextField label="Qualification" error={errors.qualification?.message} {...register('qualification')} />}
      {location && (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Area" error={errors.area?.message} {...register('area')} />
          <TextField label="City" error={errors.city?.message} {...register('city')} />
          <TextField label="State" error={errors.state?.message} {...register('state')} />
          <TextField label="PIN code" inputMode="numeric" maxLength={6} error={errors.pinCode?.message} {...register('pinCode')} />
        </div>
      )}
      <p className="text-xs text-slate-500">
        Your phone number, date of birth and guardian details can only be changed by the administrator.
      </p>
      <Button type="submit" loading={update.isPending} disabled={!isDirty}>
        Save changes
      </Button>
    </form>
  );
}

export function ProfilePage() {
  const profile = useMyProfile();

  return (
    <>
      <PageHeader title="My profile" description="Your account and profile information." />
      {profile.isPending ? (
        <LoadingState />
      ) : profile.isError ? (
        <ErrorState message={getErrorMessage(profile.error)} onRetry={() => profile.refetch()} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Details">
            <ProfileDetails user={profile.data} />
          </Card>
          <Card title="Edit profile">
            <EditProfileForm user={profile.data} />
          </Card>
        </div>
      )}
    </>
  );
}
