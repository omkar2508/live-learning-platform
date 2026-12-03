import { Badge } from '@/components/ui/Badge';
import type { FollowUpState, LeadStatus } from '@/types/operations';
import { labelize } from '@/utils/format';

const STATUS_TONE: Record<LeadStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  NEW: 'brand',
  CONTACTED: 'neutral',
  DEMO_BOOKED: 'warning',
  DEMO_DONE: 'warning',
  CONVERTED: 'success',
  CLOSED: 'danger',
};

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{labelize(status)}</Badge>;
}

export function FollowUpBadge({ state }: { state: FollowUpState }) {
  if (state === 'overdue') return <Badge tone="danger">Overdue</Badge>;
  if (state === 'today') return <Badge tone="warning">Due today</Badge>;
  return null;
}
