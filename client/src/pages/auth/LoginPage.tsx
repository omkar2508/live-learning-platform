import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { PasswordField } from '@/components/ui/PasswordField';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/utils/errors';
import { homePathFor } from '@/utils/roles';
import { loginSchema, type LoginForm } from '@/validations/auth.schemas';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { phone: '', password: '', rememberMe: false },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      const user = await login(values);
      const from = (location.state as { from?: string } | null)?.from;
      const safeFrom = from?.startsWith('/') && !from.startsWith('//') ? from : null;
      navigate(user.mustChangePassword ? '/change-password' : (safeFrom ?? homePathFor(user)), { replace: true });
    } catch (err) {
      setServerError(getErrorMessage(err, 'Unable to sign in. Please try again.'));
    }
  });

  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900">Sign in</h1>
      <p className="mt-1 text-sm text-slate-500">Use the phone number and password provided by your academy.</p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {serverError && <Alert tone="error">{serverError}</Alert>}

        <TextField
          label="Phone number"
          type="tel"
          inputMode="tel"
          autoComplete="username"
          placeholder="98765 43210"
          error={errors.phone?.message}
          {...register('phone')}
        />

        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />

        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              className="size-4 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
              {...register('rememberMe')}
            />
            Keep me signed in
          </label>
          <Link to="/forgot-password" className="text-sm font-medium text-brand-700 hover:text-brand-800">
            Forgot password?
          </Link>
        </div>

        <Button type="submit" fullWidth loading={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <p className="mt-8 text-center text-xs text-slate-400">
        Accounts are created by the academy administrator. There is no public sign-up.
      </p>
    </div>
  );
}
