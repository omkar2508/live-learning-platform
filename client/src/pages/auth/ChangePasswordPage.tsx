import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PasswordField } from '@/components/ui/PasswordField';
import { useAuth } from '@/hooks/useAuth';
import { authService } from '@/services/auth.service';
import { getErrorMessage } from '@/utils/errors';
import { homePathFor } from '@/utils/roles';
import { changePasswordSchema, type ChangePasswordForm } from '@/validations/auth.schemas';

export function ChangePasswordPage() {
  const { user, reloadUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const forced = !!user?.mustChangePassword;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordForm>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setError(null);
    setSuccess(null);
    try {
      const result = await authService.changePassword({ currentPassword, newPassword });
      reset();
      await reloadUser();
      if (forced && user) {
        navigate(homePathFor(user), { replace: true });
        return;
      }
      setSuccess(
        result.otherSessionsRevoked > 0
          ? `Password changed. You were signed out of ${result.otherSessionsRevoked} other session(s).`
          : 'Password changed successfully.',
      );
    } catch (err) {
      setError(getErrorMessage(err));
    }
  });

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-6 text-2xl font-semibold text-slate-900">Change password</h1>
      {forced && (
        <div className="mb-4">
          <Alert tone="warning" title="Please set a new password">
            You signed in with a temporary password. Choose your own password to continue.
          </Alert>
        </div>
      )}
      <Card>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          {error && <Alert tone="error">{error}</Alert>}
          {success && <Alert tone="success">{success}</Alert>}
          <PasswordField
            label={forced ? 'Temporary password' : 'Current password'}
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            {...register('currentPassword')}
          />
          <PasswordField
            label="New password"
            autoComplete="new-password"
            hint="At least 10 characters with upper and lower case letters and a number."
            error={errors.newPassword?.message}
            {...register('newPassword')}
          />
          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          <Button type="submit" loading={isSubmitting}>
            Update password
          </Button>
        </form>
      </Card>
    </div>
  );
}
