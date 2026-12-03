import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { authService } from '@/services/auth.service';
import { getErrorMessage } from '@/utils/errors';
import { forgotPasswordSchema, type ForgotPasswordForm } from '@/validations/auth.schemas';

export function ForgotPasswordPage() {
  const [result, setResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordForm>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { phone: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setResult(null);
    try {
      setResult({ tone: 'success', message: await authService.forgotPassword(values) });
    } catch (err) {
      setResult({ tone: 'error', message: getErrorMessage(err) });
    }
  });

  return (
    <div>
      <Link to="/login" className="mb-6 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
      <h1 className="text-2xl font-semibold text-slate-900">Forgot password</h1>
      <p className="mt-1 text-sm text-slate-500">
        Enter your phone number. If your account has a verified email, we will send a reset link. Otherwise, ask
        your administrator to reset your password.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
        {result && <Alert tone={result.tone}>{result.message}</Alert>}
        <TextField
          label="Phone number"
          type="tel"
          inputMode="tel"
          autoComplete="username"
          error={errors.phone?.message}
          {...register('phone')}
        />
        <Button type="submit" fullWidth loading={isSubmitting}>
          Send reset link
        </Button>
      </form>
    </div>
  );
}
