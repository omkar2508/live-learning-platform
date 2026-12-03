import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { Spinner } from '@/components/ui/Spinner';
import { TextAreaField } from '@/components/ui/TextAreaField';
import { enrollmentsService, teachersService } from '@/services/academy.service';
import type { EnrollmentSummary } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { labelize } from '@/utils/format';

/**
 * Assign/change a teacher (Admin) or recommend one (Main Teacher). Only active teachers
 * qualified for the enrollment's skill are offered; the server re-validates everything.
 */
export function AssignTeacherModal({
  enrollment,
  mode,
  open,
  onClose,
  onDone,
}: {
  enrollment: EnrollmentSummary;
  mode: 'assign' | 'recommend';
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [teacherProfileId, setTeacherProfileId] = useState('');
  const [reason, setReason] = useState('');
  const changing = mode === 'assign' && !!enrollment.currentTeacher;

  const teachers = useQuery({
    queryKey: ['teachers', 'qualified', enrollment.skill.id],
    queryFn: () => teachersService.list({ skillId: enrollment.skill.id, status: 'ACTIVE', pageSize: 100 }),
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: async (): Promise<unknown> =>
      mode === 'assign'
        ? enrollmentsService.assign(enrollment.id, { teacherProfileId, reason: reason.trim() || undefined })
        : enrollmentsService.recommend(enrollment.id, { teacherProfileId, reason: reason.trim() || undefined }),
    onSuccess: () => {
      close();
      onDone();
    },
  });

  const close = () => {
    setTeacherProfileId('');
    setReason('');
    mutation.reset();
    onClose();
  };

  const options = (teachers.data?.data ?? [])
    .filter((t) => t.id !== enrollment.currentTeacher?.teacherProfileId)
    .map((t) => ({ value: t.id, label: `${t.fullName} — ${labelize(t.teacherType)} (${t.currentAssignments} current)` }));

  const title = mode === 'recommend' ? 'Recommend a teacher' : changing ? 'Change teacher' : 'Assign teacher';

  return (
    <Modal open={open} onClose={close} title={title}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <p className="text-sm text-slate-600">
          {enrollment.skill.name} — only active teachers qualified for this skill are listed.
        </p>
        {mutation.isError && <Alert tone="error">{getErrorMessage(mutation.error)}</Alert>}
        {changing && (
          <Alert tone="warning">
            {enrollment.currentTeacher!.fullName}&apos;s assignment will be closed and kept in the history. Past sessions keep their
            original teacher.
          </Alert>
        )}
        {mode === 'recommend' && (
          <Alert tone="info">A recommendation does not change the assignment. An administrator reviews it.</Alert>
        )}
        {teachers.isPending ? (
          <Spinner className="size-5 text-slate-400" />
        ) : teachers.isError ? (
          <Alert tone="error">{getErrorMessage(teachers.error)}</Alert>
        ) : options.length === 0 ? (
          <Alert tone="warning">No other active teacher is qualified for {enrollment.skill.name}. Add the skill to a teacher first.</Alert>
        ) : (
          <SelectField
            label="Teacher"
            placeholder="Select a teacher…"
            options={options}
            value={teacherProfileId}
            onChange={(e) => setTeacherProfileId(e.target.value)}
          />
        )}
        <TextAreaField
          label={changing ? 'Reason for the change (optional)' : 'Note (optional)'}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={!teacherProfileId}>
            {mode === 'recommend' ? 'Send recommendation' : changing ? 'Change teacher' : 'Assign teacher'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
