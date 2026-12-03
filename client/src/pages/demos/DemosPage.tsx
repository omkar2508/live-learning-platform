import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarView, calendarRange, type CalendarViewMode } from '@/components/CalendarView';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { FilterSelect } from '@/components/ui/SearchInput';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { demosService } from '@/services/operations.service';
import type { DemoSlotStatus } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { can } from '@/utils/permissions';
import { rangeForKeys, SCHOOL_TIMEZONE, todayKey } from '@/utils/time';
import { DemoSlotModal } from './DemoSlotModal';

/** Demo calendar. Admins see every slot; Main Teachers see the demos they conduct. */
export function DemosPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canManage = can(user, 'demos:manage');
  const [view, setView] = useState<CalendarViewMode>('week');
  const [anchor, setAnchor] = useState(todayKey());
  const [status, setStatus] = useState<DemoSlotStatus | ''>('');
  const [creating, setCreating] = useState(false);
  const { fromKey, toKey } = calendarRange(view, anchor);
  const range = rangeForKeys(fromKey, toKey);

  const slots = useQuery({
    queryKey: ['demo-slots', 'calendar', range, status],
    queryFn: () => demosService.slots({ ...range, ...(status ? { status } : {}), pageSize: 100 }),
  });

  return (
    <>
      <PageHeader
        title={canManage ? 'Demo management' : 'My demos'}
        description={canManage ? 'Plan demo slots, book leads and follow up on evaluations.' : 'Demos you conduct. Open one to mark attendance and evaluate.'}
        actions={canManage && <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New demo slot</Button>}
      />
      <Card>
        {slots.isError ? (
          <ErrorState message={getErrorMessage(slots.error)} onRetry={() => slots.refetch()} />
        ) : (
          <>
            <CalendarView
              views={['day', 'week', 'list']}
              view={view === 'month' ? 'week' : view}
              anchor={anchor}
              timezone={SCHOOL_TIMEZONE}
              onViewChange={setView}
              onAnchorChange={setAnchor}
              onSelect={(id) => navigate(`/demos/${id}`)}
              emptyLabel="No demo slots in this period."
              toolbarExtra={
                <FilterSelect
                  label="Status"
                  value={status}
                  onChange={(v) => setStatus(v as DemoSlotStatus | '')}
                  options={[
                    { value: '', label: 'All demos' },
                    { value: 'SCHEDULED', label: 'Upcoming' },
                    { value: 'COMPLETED', label: 'Completed' },
                    { value: 'CANCELLED', label: 'Cancelled' },
                  ]}
                />
              }
              events={(slots.data?.data ?? []).map((s) => ({
                id: s.id,
                start: s.scheduledStartAt,
                end: s.scheduledEndAt,
                title: `${s.skill.name} demo`,
                subtitle: `${s.mainTeacher.fullName} · ${s.mode === 'ONE_TO_ONE' ? '1:1' : 'Group'} · ${s.booked}/${s.capacity} booked`,
                tone: s.status === 'CANCELLED' ? 'neutral' : s.status === 'COMPLETED' ? 'success' : s.available === 0 ? 'warning' : 'brand',
                muted: s.status === 'CANCELLED',
              }))}
            />
            {slots.isPending && <LoadingState label="Loading demos…" />}
          </>
        )}
      </Card>
      {canManage && <DemoSlotModal open={creating} onClose={() => setCreating(false)} />}
    </>
  );
}
