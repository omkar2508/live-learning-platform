import type { LucideIcon } from 'lucide-react';

interface StatCardProps {
  label: string;
  icon: LucideIcon;
  /** Real value when available; omitted values render an explicit "not available yet" state. */
  value?: number | string;
  pendingNote?: string;
}

export function StatCard({ label, icon: Icon, value, pendingNote = 'Available in a later module' }: StatCardProps) {
  return (
    <div className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <div className="rounded-lg bg-brand-50 p-2 text-brand-700">
          <Icon className="size-5" aria-hidden="true" />
        </div>
      </div>
      {value !== undefined ? (
        <p className="mt-3 text-2xl font-semibold text-slate-900">{value}</p>
      ) : (
        <>
          <p className="mt-3 text-2xl font-semibold text-slate-300" aria-label="Not available">
            —
          </p>
          <p className="mt-1 text-xs text-slate-400">{pendingNote}</p>
        </>
      )}
    </div>
  );
}
