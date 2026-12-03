import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/Badge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { JoinButton } from '@/pages/sessions/SessionDetailPage';
import { sessionsService } from '@/services/operations.service';
import { getErrorMessage } from '@/utils/errors';
import { formatInZone } from '@/utils/time';

/** Next scheduled classes visible to the current user (API-scoped), with Join when a link exists. */
export function UpcomingSessions({ days = 14, teacherProfileId, emptyText }: { days?: number; teacherProfileId?: string; emptyText: string }) {
  const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const to = new Date(Date.now() + days * 86_400_000).toISOString();
  const q = useQuery({
    queryKey: ['sessions', 'upcoming', teacherProfileId ?? 'mine', days],
    queryFn: () => sessionsService.list({ from, to, status: 'SCHEDULED', pageSize: 20, ...(teacherProfileId ? { teacherProfileId } : {}) }),
  });
  if (q.isPending) return <LoadingState label="Loading classes…" />;
  if (q.isError) return <ErrorState message={getErrorMessage(q.error)} onRetry={() => q.refetch()} />;
  const rows = q.data.data.filter((s) => new Date(s.scheduledEndAt) > new Date()).slice(0, 8);
  if (rows.length === 0) return <EmptyState icon={<CalendarDays className="size-6" />} title="No upcoming classes" description={emptyText} />;
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map((s) => {
        const soon = new Date(s.scheduledStartAt).getTime() - Date.now() < 60 * 60_000;
        return (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <Link to={`/sessions/${s.id}`} className="font-medium text-brand-700 hover:underline">
                {formatInZone(s.scheduledStartAt, s.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </Link>
              <p className="text-xs text-slate-500">
                {s.batch.name} · {s.skill.name} · {s.actualTeacher.fullName}
                {s.sessionType === 'MAKE_UP' && <> · <Badge tone="warning">Make-up</Badge></>}
              </p>
            </div>
            {s.hasMeetingLink && soon && <JoinButton sessionId={s.id} />}
          </li>
        );
      })}
    </ul>
  );
}
