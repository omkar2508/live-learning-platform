import { useSkills } from '@/hooks/useSkills';
import { Spinner } from './ui/Spinner';

/** Multi-select of ACTIVE skills from the catalog (controlled). */
export function SkillPicker({
  label,
  value,
  onChange,
  error,
  hint,
  excludeIds = [],
}: {
  label: string;
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  hint?: string;
  excludeIds?: string[];
}) {
  const skills = useSkills('ACTIVE');
  const options = (skills.data ?? []).filter((s) => !excludeIds.includes(s.id));

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium text-slate-700">{label}</legend>
      {skills.isPending ? (
        <Spinner className="size-5 text-slate-400" />
      ) : skills.isError ? (
        <p className="text-sm text-red-600">Could not load skills.</p>
      ) : options.length === 0 ? (
        <p className="text-sm text-slate-500">No active skills available. Add skills on the Skills page first.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((s) => {
            const checked = value.includes(s.id);
            return (
              <label
                key={s.id}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  checked ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <input type="checkbox" className="size-4 rounded border-slate-300" checked={checked} onChange={() => toggle(s.id)} />
                {s.name}
              </label>
            );
          })}
        </div>
      )}
      {error ? <p className="mt-1.5 text-sm text-red-600">{error}</p> : hint ? <p className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}
    </fieldset>
  );
}
