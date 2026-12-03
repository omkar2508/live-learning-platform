import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import {
  addDaysKey,
  dateKeyInZone,
  daysInMonth,
  formatDayKey,
  isoWeekdayOfKey,
  startOfMonthKey,
  startOfWeekKey,
  timeInZone,
  todayKey,
  WEEKDAYS,
} from '@/utils/time';

export type CalendarViewMode = 'day' | 'week' | 'month' | 'list';

export interface CalendarEvent {
  id: string;
  start: string;
  end: string;
  title: string;
  subtitle?: string;
  tone: 'brand' | 'neutral' | 'danger' | 'success' | 'warning';
  /** Strike-through for cancelled/rescheduled items. */
  muted?: boolean;
}

const TONES: Record<CalendarEvent['tone'], string> = {
  brand: 'border-brand-600 bg-brand-50 text-brand-900',
  neutral: 'border-slate-400 bg-slate-50 text-slate-700',
  danger: 'border-red-500 bg-red-50 text-red-800',
  success: 'border-emerald-500 bg-emerald-50 text-emerald-800',
  warning: 'border-amber-500 bg-amber-50 text-amber-900',
};

/** Inclusive date-key range a view covers. */
export function calendarRange(view: CalendarViewMode, anchor: string) {
  if (view === 'day') return { fromKey: anchor, toKey: anchor };
  if (view === 'week') {
    const from = startOfWeekKey(anchor);
    return { fromKey: from, toKey: addDaysKey(from, 6) };
  }
  if (view === 'month') {
    const first = startOfMonthKey(anchor);
    const from = startOfWeekKey(first);
    const last = addDaysKey(first, daysInMonth(first) - 1);
    return { fromKey: from, toKey: addDaysKey(startOfWeekKey(last), 6) };
  }
  return { fromKey: anchor, toKey: addDaysKey(anchor, 29) };
}

function step(view: CalendarViewMode, anchor: string, dir: 1 | -1) {
  if (view === 'day') return addDaysKey(anchor, dir);
  if (view === 'week') return addDaysKey(anchor, 7 * dir);
  if (view === 'list') return addDaysKey(anchor, 30 * dir);
  const [y, m] = anchor.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + dir, 1));
  return d.toISOString().slice(0, 10);
}

function EventCard({ e, tz, onSelect, compact }: { e: CalendarEvent; tz: string; onSelect: (id: string) => void; compact?: boolean }) {
  return (
    <button
      onClick={() => onSelect(e.id)}
      className={`w-full rounded-md border-l-4 px-2 py-1.5 text-left text-xs transition-shadow hover:shadow ${TONES[e.tone]} ${e.muted ? 'opacity-60' : ''}`}
    >
      <span className="font-semibold">{timeInZone(e.start, tz)}</span>{' '}
      <span className={e.muted ? 'line-through' : ''}>{e.title}</span>
      {!compact && e.subtitle && <span className="mt-0.5 block truncate text-[11px] opacity-80">{e.subtitle}</span>}
    </button>
  );
}

interface CalendarViewProps {
  events: CalendarEvent[];
  view: CalendarViewMode;
  views?: CalendarViewMode[];
  anchor: string;
  timezone: string;
  onViewChange: (v: CalendarViewMode) => void;
  onAnchorChange: (key: string) => void;
  onSelect: (id: string) => void;
  toolbarExtra?: ReactNode;
  emptyLabel?: string;
}

/** Day / week / month / list calendar over materialized events, rendered in one time zone. */
export function CalendarView({
  events,
  view,
  views = ['day', 'week', 'month', 'list'],
  anchor,
  timezone,
  onViewChange,
  onAnchorChange,
  onSelect,
  toolbarExtra,
  emptyLabel = 'Nothing scheduled in this period.',
}: CalendarViewProps) {
  const { fromKey, toKey } = calendarRange(view, anchor);
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of [...events].sort((a, b) => a.start.localeCompare(b.start))) {
    const key = dateKeyInZone(new Date(e.start), timezone);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }
  const today = todayKey(timezone);
  const days: string[] = [];
  for (let d = fromKey; d <= toKey; d = addDaysKey(d, 1)) days.push(d);

  const title =
    view === 'month'
      ? formatDayKey(anchor, { month: 'long', year: 'numeric' })
      : view === 'day'
        ? formatDayKey(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : `${formatDayKey(fromKey, { day: 'numeric', month: 'short' })} – ${formatDayKey(toKey, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="secondary" className="px-2.5" aria-label="Previous" onClick={() => onAnchorChange(step(view, anchor, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="secondary" onClick={() => onAnchorChange(today)}>
            Today
          </Button>
          <Button variant="secondary" className="px-2.5" aria-label="Next" onClick={() => onAnchorChange(step(view, anchor, 1))}>
            <ChevronRight className="size-4" />
          </Button>
          <h2 className="ml-2 text-base font-semibold text-slate-900">{title}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {toolbarExtra}
          <div className="inline-flex rounded-lg ring-1 ring-slate-300" role="group" aria-label="Calendar view">
            {views.map((v) => (
              <button
                key={v}
                onClick={() => onViewChange(v)}
                aria-pressed={view === v}
                className={`px-3 py-2 text-sm font-medium capitalize first:rounded-l-lg last:rounded-r-lg ${view === v ? 'bg-brand-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="mb-3 text-xs text-slate-400">Times shown in {timezone}</p>

      {view === 'month' ? (
        <div className="overflow-x-auto">
          <div className="grid min-w-[720px] grid-cols-7 gap-px overflow-hidden rounded-lg bg-slate-200 ring-1 ring-slate-200">
            {WEEKDAYS.map((w) => (
              <div key={w.value} className="bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-500">
                {w.short}
              </div>
            ))}
            {days.map((d) => {
              const list = byDay.get(d) ?? [];
              const outside = d.slice(0, 7) !== anchor.slice(0, 7);
              return (
                <div key={d} className={`min-h-24 bg-white p-1.5 ${outside ? 'bg-slate-50/60' : ''}`}>
                  <button
                    onClick={() => {
                      onAnchorChange(d);
                      onViewChange('day');
                    }}
                    className={`mb-1 text-xs font-medium ${d === today ? 'rounded-full bg-brand-700 px-1.5 text-white' : outside ? 'text-slate-400' : 'text-slate-600'}`}
                  >
                    {Number(d.slice(8))}
                  </button>
                  <div className="space-y-1">
                    {list.slice(0, 3).map((e) => (
                      <EventCard key={e.id} e={e} tz={timezone} onSelect={onSelect} compact />
                    ))}
                    {list.length > 3 && <p className="text-[11px] text-slate-500">+{list.length - 3} more</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : view === 'week' ? (
        <div className="grid gap-3 md:grid-cols-7">
          {days.map((d) => (
            <div key={d} className={`rounded-lg p-2 ring-1 ${d === today ? 'ring-brand-300' : 'ring-slate-200'}`}>
              <p className={`mb-2 text-xs font-semibold ${d === today ? 'text-brand-700' : 'text-slate-500'}`}>{formatDayKey(d)}</p>
              <div className="space-y-1.5">
                {(byDay.get(d) ?? []).map((e) => (
                  <EventCard key={e.id} e={e} tz={timezone} onSelect={onSelect} />
                ))}
                {!byDay.get(d)?.length && <p className="text-[11px] text-slate-300">—</p>}
              </div>
            </div>
          ))}
        </div>
      ) : events.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">{emptyLabel}</p>
      ) : (
        <div className="space-y-4">
          {days
            .filter((d) => byDay.get(d)?.length)
            .map((d) => (
              <div key={d}>
                <p className={`mb-2 text-sm font-semibold ${d === today ? 'text-brand-700' : 'text-slate-700'}`}>
                  {formatDayKey(d, { weekday: 'long', day: 'numeric', month: 'long' })}
                  {isoWeekdayOfKey(d) && d === today ? ' · Today' : ''}
                </p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {byDay.get(d)!.map((e) => (
                    <EventCard key={e.id} e={e} tz={timezone} onSelect={onSelect} />
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
