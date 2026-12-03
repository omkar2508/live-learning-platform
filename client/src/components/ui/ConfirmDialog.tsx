import { useState, type ReactNode } from 'react';
import { getErrorMessage } from '@/utils/errors';
import { Alert } from './Alert';
import { Button } from './Button';
import { Modal } from './Modal';
import { TextAreaField } from './TextAreaField';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  /** Require a written reason (recorded in the audit log). */
  reason?: 'required' | 'optional';
  onConfirm: (reason: string) => Promise<unknown>;
  onClose: () => void;
}

/** Guards destructive or history-changing actions (deactivation, reassignment, revocation). */
export function ConfirmDialog({ open, title, message, confirmLabel, tone = 'danger', reason, onConfirm, onClose }: ConfirmDialogProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setText('');
    setError(null);
    onClose();
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(text.trim());
      setText('');
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reasonMissing = reason === 'required' && text.trim().length < 3;

  return (
    <Modal open={open} onClose={close} title={title}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="text-sm text-slate-600">{message}</div>
        {reason && (
          <TextAreaField
            label={reason === 'required' ? 'Reason (recorded in the audit log)' : 'Reason (optional)'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
          />
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant={tone} onClick={confirm} loading={busy} disabled={reasonMissing}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
