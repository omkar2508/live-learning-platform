import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';

/** Shows a server-generated temporary password once. It is never retrievable again. */
export function TemporaryPasswordNotice({ password, name }: { password: string; name: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-3">
      <Alert tone="warning" title="Share this temporary password securely">
        {name} must change it at first sign-in. It will not be shown again.
      </Alert>
      <div className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-3">
        <code className="flex-1 font-mono text-base tracking-wider text-white select-all">{password}</code>
        <button
          onClick={copy}
          className="rounded-md p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
          aria-label="Copy temporary password"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </button>
      </div>
    </div>
  );
}
