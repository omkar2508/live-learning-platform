import { isAxiosError } from 'axios';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import type { ExistingUserConflict } from '@/types/academy';
import { ROLE_LABELS } from '@/utils/roles';

/** Extracts the "phone belongs to an existing person" conflict returned by create endpoints. */
export function existingUserConflict(error: unknown): ExistingUserConflict | null {
  if (!isAxiosError(error)) return null;
  const body = error.response?.data as { error?: { code?: string; details?: ExistingUserConflict } } | undefined;
  return body?.error?.code === 'EXISTING_USER_CONFIRMATION_REQUIRED' && body.error.details ? body.error.details : null;
}

/** Lets the admin explicitly link a new profile to the existing identity instead of duplicating it. */
export function ExistingUserPrompt({
  conflict,
  profileLabel,
  onConfirm,
  loading,
}: {
  conflict: ExistingUserConflict;
  profileLabel: string;
  onConfirm: () => void;
  loading: boolean;
}) {
  return (
    <Alert tone="warning" title="This phone number already belongs to someone">
      <p>
        <span className="font-medium">{conflict.fullName}</span> is already registered as{' '}
        {conflict.roles.map((r) => ROLE_LABELS[r]).join(', ') || 'a user'}. One person keeps one account — you can add a{' '}
        {profileLabel} profile to the same account. They will continue to sign in with their existing password.
      </p>
      <Button className="mt-3" variant="secondary" onClick={onConfirm} loading={loading}>
        Add {profileLabel} profile to {conflict.fullName}
      </Button>
    </Alert>
  );
}
