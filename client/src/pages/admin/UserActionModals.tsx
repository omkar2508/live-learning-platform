import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { inputClass } from '@/components/ui/TextField';
import { usersService } from '@/services/users.service';
import { USER_STATUSES, type User, type UserStatus } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { TemporaryPasswordNotice } from './TemporaryPasswordNotice';

export function ChangeStatusModal({ user, onClose }: { user: User | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<UserStatus>('ACTIVE');
  const [reason, setReason] = useState('');
  const [prevUserId, setPrevUserId] = useState<string | null>(null);

  // Reset the form whenever a different user is selected.
  if (user && user.id !== prevUserId) {
    setPrevUserId(user.id);
    setStatus(user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE');
    setReason('');
  }

  const mutation = useMutation({
    mutationFn: () => usersService.updateStatus(user!.id, { status, reason: reason.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      close();
    },
  });

  const close = () => {
    mutation.reset();
    setPrevUserId(null);
    onClose();
  };

  return (
    <Modal open={!!user} onClose={close} title="Change account status">
      {user && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-600">
            <span className="font-medium text-slate-900">{user.fullName}</span> is currently{' '}
            <span className="font-medium">{user.status.toLowerCase()}</span>.
          </p>
          {mutation.isError && <Alert tone="error">{getErrorMessage(mutation.error)}</Alert>}
          <div>
            <label htmlFor="status" className="mb-1.5 block text-sm font-medium text-slate-700">
              New status
            </label>
            <select id="status" value={status} onChange={(e) => setStatus(e.target.value as UserStatus)} className={inputClass(false)}>
              {USER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="reason" className="mb-1.5 block text-sm font-medium text-slate-700">
              Reason (recorded in the audit log)
            </label>
            <textarea
              id="reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass(false)}
              maxLength={500}
            />
          </div>
          {status !== 'ACTIVE' && (
            <Alert tone="warning">The user will be signed out of all devices immediately.</Alert>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={status === 'ACTIVE' ? 'primary' : 'danger'}
              loading={mutation.isPending}
              disabled={reason.trim().length < 3 || status === user.status}
            >
              Update status
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function ResetPasswordModal({ user, onClose }: { user: User | null; onClose: () => void }) {
  const mutation = useMutation({ mutationFn: () => usersService.resetPassword(user!.id) });

  const close = () => {
    mutation.reset();
    onClose();
  };

  return (
    <Modal open={!!user} onClose={close} title="Reset password">
      {user &&
        (mutation.isSuccess ? (
          <div className="space-y-4">
            <TemporaryPasswordNotice name={user.fullName} password={mutation.data.temporaryPassword} />
            <div className="flex justify-end">
              <Button onClick={close}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {mutation.isError && <Alert tone="error">{getErrorMessage(mutation.error)}</Alert>}
            <p className="text-sm text-slate-600">
              Generate a new temporary password for <span className="font-medium text-slate-900">{user.fullName}</span>?
              They will be signed out everywhere and must choose a new password at next sign-in.
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button variant="danger" loading={mutation.isPending} onClick={() => mutation.mutate()}>
                Reset password
              </Button>
            </div>
          </div>
        ))}
    </Modal>
  );
}
