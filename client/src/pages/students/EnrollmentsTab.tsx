import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { enrollmentsService, studentsService } from '@/services/academy.service';
import type { EnrollmentSummary, StudentDetail } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime, labelize, todayIso } from '@/utils/format';
import { can } from '@/utils/permissions';
import { EnrollmentAssignments } from './EnrollmentAssignments';

function AddEnrollmentModal({ student, open, onClose }: { student: StudentDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const skills = useSkills('ACTIVE');
  const [skillId, setSkillId] = useState('');
  const [enrolledAt, setEnrolledAt] = useState(todayIso());
  const enrolled = new Set(student.enrollments.map((e) => e.skill.id));
  const options = (skills.data ?? []).filter((s) => !enrolled.has(s.id)).map((s) => ({ value: s.id, label: s.name }));

  const add = useMutation({
    mutationFn: () => studentsService.addEnrollment(student.id, { skillId, enrolledAt }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      close();
    },
  });

  const close = () => {
    setSkillId('');
    setEnrolledAt(todayIso());
    add.reset();
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title="Add skill enrollment">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        {add.isError && <Alert tone="error">{getErrorMessage(add.error)}</Alert>}
        {options.length === 0 && !skills.isPending ? (
          <Alert tone="info">
            The student is enrolled in every active skill. Inactive enrollments can be reactivated from the list instead.
          </Alert>
        ) : (
          <SelectField label="Skill" placeholder="Select a skill…" options={options} value={skillId} onChange={(e) => setSkillId(e.target.value)} />
        )}
        <TextField label="Enrollment date" type="date" max={todayIso()} value={enrolledAt} onChange={(e) => setEnrolledAt(e.target.value)} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={add.isPending} disabled={!skillId}>
            Enroll
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function StatusHistory({ enrollmentId }: { enrollmentId: string }) {
  const detail = useQuery({ queryKey: ['enrollments', enrollmentId, 'detail'], queryFn: () => enrollmentsService.get(enrollmentId) });
  if (!detail.data?.statusHistory?.length) return null;
  return (
    <div>
      <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Enrollment history</p>
      <ol className="space-y-1 text-sm">
        {detail.data.statusHistory.map((h) => (
          <li key={h.id} className="text-slate-600">
            <span className="text-slate-400">{formatDateTime(h.createdAt)}</span> ·{' '}
            {h.fromStatus ? `${labelize(h.fromStatus)} → ${labelize(h.toStatus)}` : `Enrolled (${labelize(h.toStatus)})`} by {h.changedBy.fullName}
            {h.reason && <span className="text-slate-500"> — {h.reason}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function EnrollmentsTab({ student }: { student: StudentDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'enrollments:manage');
  const showAssignments = can(user, 'assignments:read');
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<EnrollmentSummary | null>(null);

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" /> Add enrollment
          </Button>
        </div>
      )}

      {student.enrollments.length === 0 ? (
        <EmptyState icon={<BookOpen className="size-6" />} title="No enrollments" description="The student is not enrolled in any skill yet." />
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
          {student.enrollments.map((e) => {
            const open = expanded === e.id;
            return (
              <li key={e.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    className="flex items-center gap-2 text-left"
                    onClick={() => setExpanded(open ? null : e.id)}
                    aria-expanded={open}
                    disabled={!showAssignments}
                  >
                    {showAssignments &&
                      (open ? <ChevronDown className="size-4 text-slate-400" /> : <ChevronRight className="size-4 text-slate-400" />)}
                    <span className="font-medium text-slate-900">{e.skill.name}</span>
                    <Badge tone={e.status === 'ACTIVE' ? 'success' : 'neutral'}>{labelize(e.status)}</Badge>
                    {e.skill.status === 'INACTIVE' && <Badge tone="warning">Skill inactive</Badge>}
                  </button>
                  <div className="flex items-center gap-3 text-sm text-slate-500">
                    <span>
                      Since {formatDate(e.enrolledAt)}
                      {e.inactivatedAt && ` · inactive since ${formatDate(e.inactivatedAt)}`}
                    </span>
                    {canManage && (
                      <Button variant="ghost" className="px-2.5 py-1" onClick={() => setStatusTarget(e)}>
                        {e.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  Teacher: {e.currentTeacher ? <span className="text-slate-700">{e.currentTeacher.fullName}</span> : 'not assigned'}
                </p>
                {open && (
                  <div className="mt-4 space-y-4">
                    <EnrollmentAssignments enrollment={e} studentId={student.id} />
                    <StatusHistory enrollmentId={e.id} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canManage && <AddEnrollmentModal student={student} open={adding} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!statusTarget}
        title={statusTarget?.status === 'ACTIVE' ? 'Deactivate enrollment' : 'Reactivate enrollment'}
        tone={statusTarget?.status === 'ACTIVE' ? 'danger' : 'primary'}
        confirmLabel={statusTarget?.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        reason="required"
        message={
          statusTarget?.status === 'ACTIVE' ? (
            <>
              The {statusTarget?.skill.name} enrollment will become inactive
              {statusTarget?.currentTeacher ? ` and ${statusTarget.currentTeacher.fullName}'s assignment will be closed` : ''}. History is
              kept and it can be reactivated later.
            </>
          ) : (
            <>The {statusTarget?.skill.name} enrollment will become active again. A teacher must be assigned again separately.</>
          )
        }
        onClose={() => setStatusTarget(null)}
        onConfirm={async (reason) => {
          await enrollmentsService.setStatus(statusTarget!.id, { status: statusTarget!.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason });
          await queryClient.invalidateQueries({ queryKey: ['students'] });
          await queryClient.invalidateQueries({ queryKey: ['enrollments', statusTarget!.id] });
        }}
      />
    </div>
  );
}
