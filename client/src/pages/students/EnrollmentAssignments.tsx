import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { enrollmentsService } from '@/services/academy.service';
import type { EnrollmentSummary, TeacherRecommendation } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime } from '@/utils/format';
import { can } from '@/utils/permissions';
import { AssignTeacherModal } from './AssignTeacherModal';

/** Current teacher, assignment history and (for staff) recommendations of one enrollment. */
export function EnrollmentAssignments({ enrollment, studentId }: { enrollment: EnrollmentSummary; studentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canAssign = can(user, 'assignments:manage');
  const canRecommend = can(user, 'assignments:recommend');
  const canSeeRecommendations = can(user, 'teachers:read');
  const active = enrollment.status === 'ACTIVE';

  const [modal, setModal] = useState<'assign' | 'recommend' | null>(null);
  const [ending, setEnding] = useState(false);
  const [accepting, setAccepting] = useState<TeacherRecommendation | null>(null);
  const [dismissing, setDismissing] = useState<TeacherRecommendation | null>(null);

  const assignments = useQuery({
    queryKey: ['enrollments', enrollment.id, 'assignments'],
    queryFn: () => enrollmentsService.listAssignments(enrollment.id),
  });
  const recommendations = useQuery({
    queryKey: ['enrollments', enrollment.id, 'recommendations'],
    queryFn: () => enrollmentsService.listRecommendations(enrollment.id),
    enabled: canSeeRecommendations,
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['enrollments', enrollment.id] }),
      queryClient.invalidateQueries({ queryKey: ['students', 'detail', studentId] }),
      queryClient.invalidateQueries({ queryKey: ['teachers'] }),
    ]);
  };

  const pending = (recommendations.data ?? []).filter((r) => r.status === 'PENDING');
  const history = (assignments.data ?? []).filter((a) => !a.isCurrent);

  return (
    <div className="space-y-4 rounded-lg bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <UserCheck className="size-4 text-slate-500" aria-hidden="true" />
          {enrollment.currentTeacher ? (
            <span>
              Current teacher: <span className="font-medium text-slate-900">{enrollment.currentTeacher.fullName}</span>
              <span className="text-slate-500"> · since {formatDate(enrollment.currentTeacher.since)}</span>
            </span>
          ) : (
            <span className="text-slate-500">No teacher assigned</span>
          )}
        </div>
        {active && (
          <div className="flex flex-wrap gap-2">
            {canAssign && (
              <Button variant="secondary" className="px-3 py-1.5" onClick={() => setModal('assign')}>
                {enrollment.currentTeacher ? 'Change teacher' : 'Assign teacher'}
              </Button>
            )}
            {canAssign && enrollment.currentTeacher && (
              <Button variant="ghost" className="px-3 py-1.5" onClick={() => setEnding(true)}>
                End assignment
              </Button>
            )}
            {canRecommend && (
              <Button variant="secondary" className="px-3 py-1.5" onClick={() => setModal('recommend')}>
                Recommend teacher
              </Button>
            )}
          </div>
        )}
      </div>

      {canSeeRecommendations && pending.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Pending recommendations</p>
          {pending.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white p-3 text-sm ring-1 ring-slate-200">
              <div>
                <span className="font-medium">{r.teacher.fullName}</span>{' '}
                <span className="text-slate-500">
                  recommended by {r.recommendedBy.fullName} · {formatDate(r.createdAt)}
                </span>
                {r.reason && <p className="mt-0.5 text-slate-600">“{r.reason}”</p>}
              </div>
              {canAssign && active && (
                <div className="flex gap-2">
                  <Button className="px-3 py-1.5" onClick={() => setAccepting(r)}>
                    Accept
                  </Button>
                  <Button variant="ghost" className="px-3 py-1.5" onClick={() => setDismissing(r)}>
                    Dismiss
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
          <History className="size-3.5" aria-hidden="true" /> Assignment history
        </p>
        {assignments.isPending ? (
          <LoadingState label="Loading history…" />
        ) : assignments.isError ? (
          <ErrorState message={getErrorMessage(assignments.error)} onRetry={() => assignments.refetch()} />
        ) : history.length === 0 ? (
          <p className="text-sm text-slate-500">No previous teachers.</p>
        ) : (
          <ol className="space-y-2">
            {history.map((a) => (
              <li key={a.id} className="rounded-md bg-white p-3 text-sm ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.teacher.fullName}</span>
                  <Badge>{formatDate(a.startAt)} – {formatDate(a.endAt)}</Badge>
                </div>
                <p className="mt-1 text-slate-500">
                  Assigned by {a.assignedBy.fullName}
                  {a.endedBy && <> · ended by {a.endedBy.fullName} on {formatDateTime(a.endAt)}</>}
                </p>
                {a.endReason && <p className="mt-0.5 text-slate-600">Reason: {a.endReason}</p>}
              </li>
            ))}
          </ol>
        )}
      </div>

      {modal && <AssignTeacherModal enrollment={enrollment} mode={modal} open onClose={() => setModal(null)} onDone={refresh} />}
      <ConfirmDialog
        open={ending}
        title="End teacher assignment"
        confirmLabel="End assignment"
        reason="optional"
        message={
          <>
            {enrollment.currentTeacher?.fullName} will no longer be assigned to this {enrollment.skill.name} enrollment. The assignment
            stays in the history.
          </>
        }
        onClose={() => setEnding(false)}
        onConfirm={async (reason) => {
          await enrollmentsService.endAssignment(enrollment.id, enrollment.currentTeacher!.assignmentId, reason || undefined);
          await refresh();
        }}
      />
      <ConfirmDialog
        open={!!accepting}
        title="Accept recommendation"
        tone="primary"
        confirmLabel="Assign teacher"
        reason="optional"
        message={
          <>
            Assign <span className="font-medium text-slate-900">{accepting?.teacher.fullName}</span> to this enrollment
            {enrollment.currentTeacher ? `, replacing ${enrollment.currentTeacher.fullName}` : ''}?
          </>
        }
        onClose={() => setAccepting(null)}
        onConfirm={async (reason) => {
          await enrollmentsService.assign(enrollment.id, {
            teacherProfileId: accepting!.teacher.teacherProfileId,
            recommendationId: accepting!.id,
            reason: reason || accepting!.reason || 'Accepted Main Teacher recommendation',
          });
          await refresh();
        }}
      />
      <ConfirmDialog
        open={!!dismissing}
        title="Dismiss recommendation"
        confirmLabel="Dismiss"
        reason="optional"
        message={<>Dismiss the recommendation of {dismissing?.teacher.fullName}? It stays on record as dismissed.</>}
        onClose={() => setDismissing(null)}
        onConfirm={async (note) => {
          await enrollmentsService.dismissRecommendation(enrollment.id, dismissing!.id, note || undefined);
          await refresh();
        }}
      />
    </div>
  );
}
