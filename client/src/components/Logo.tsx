export const APP_NAME = import.meta.env.VITE_APP_NAME || 'Live Learning Platform';

/** Logo placeholder until brand assets are supplied. */
export function Logo({ compact = false, inverted = false }: { compact?: boolean; inverted?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`grid size-9 shrink-0 place-items-center rounded-lg text-sm font-bold ${
          inverted ? 'bg-white text-brand-800' : 'bg-brand-700 text-white'
        }`}
        aria-hidden="true"
      >
        LL
      </div>
      {!compact && (
        <span className={`text-base font-semibold leading-tight ${inverted ? 'text-white' : 'text-slate-900'}`}>{APP_NAME}</span>
      )}
    </div>
  );
}
