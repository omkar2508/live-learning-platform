import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { PasswordField } from '@/components/ui/PasswordField';
import { authService } from '@/services/auth.service';
import { getErrorMessage } from '@/utils/errors';
import { resetPasswordSchema, type ResetPasswordForm } from '@/validations/auth.schemas';

const PASSWORD_HINT = 'At least 10 characters with upper and lower case letters and a number.';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  // Capture the token once, then remove it from the address bar and browser history.
  const [token] = useState(() => searchParams.get('token') ?? '');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.has('token')) window.history.replaceState(null, '', '/reset-password');
  }, [searchParams]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordForm>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async ({ newPassword }) => {
    setError(null);
    try {
      setDone(await authService.resetPassword({ token, newPassword }));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  });

  if (!token) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900">Reset password</h1>
        <Alert tone="error">This reset link is missing or malformed. Please request a new one.</Alert>
        <Link to="/forgot-password" className="text-sm font-medium text-brand-700 hover:text-brand-800">
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900">Choose a new password</h1>
      {done ? (
        <div className="mt-6 space-y-4">
          <Alert tone="success">{done}</Alert>
          <Link to="/login" className="text-sm font-medium text-brand-700 hover:text-brand-800">
            Go to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
          {error && <Alert tone="error">{error}</Alert>}
          <PasswordField
            label="New password"
            autoComplete="new-password"
            hint={PASSWORD_HINT}
            error={errors.newPassword?.message}
            {...register('newPassword')}
          />
          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          <Button type="submit" fullWidth loading={isSubmitting}>
            Reset password
          </Button>
        </form>
      )}
    </div>
  );
}
