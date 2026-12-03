import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { TextField } from '@/components/ui/TextField';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import { teachersService } from '@/services/academy.service';
import { batchesService, leadsService, type ConvertInput } from '@/services/operations.service';
import { GUARDIAN_RELATIONSHIPS, type GuardianRelationship } from '@/types/user';
import type { ConversionResult, LeadDetail } from '@/types/operations';
import { getErrorMessage } from '@/utils/errors';
import { labelize, todayIso } from '@/utils/format';
import { ROLE_LABELS } from '@/utils/roles';
import { isMinorDob } from '@/validations/user.schemas';

const PENDING_LABEL = { TEACHER_ASSIGNMENT: 'Assign a teacher', BATCH_MEMBERSHIP: 'Add to a batch' } as const;

/**
 * Converts an evaluated lead. Teacher and batch are optional: anything left out stays a
 * visible pending step on the student's enrollment (never silently assigned).
 */
export function ConvertLeadModal({ lead, open, onClose }: { lead: LeadDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const existing = lead.existingIdentity;
  const evaluation = lead.bookings.find((b) => b.evaluation)?.evaluation ?? null;
  const [confirmReuse, setConfirmReuse] = useState(false);
  const [dob, setDob] = useState('');
  const [city, setCity] = useState('');
  const [contact, setContact] = useState({ name: '', relationship: '', phone: '' });
  const [guardian, setGuardian] = useState<{ name: string; relationship: GuardianRelationship | ''; phone: string }>({ name: '', relationship: '', phone: '' });
  const [teacherId, setTeacherId] = useState(evaluation?.recommendedSubTeacher?.teacherProfileId ?? '');
  const [batchId, setBatchId] = useState('');
  const [result, setResult] = useState<ConversionResult | null>(null);

  const needsProfile = !existing?.studentProfileId || !confirmReuse;
  const minor = !!dob && isMinorDob(dob);

  const teachers = useQuery({
    queryKey: ['teachers', 'qualified', lead.interestedSkill.id],
    queryFn: () => teachersService.list({ skillId: lead.interestedSkill.id, status: 'ACTIVE', pageSize: 100 }),
    enabled: open,
  });
  const batches = useQuery({
    queryKey: ['batches', 'for-skill', lead.interestedSkill.id],
    queryFn: async () => (await batchesService.list({ skillId: lead.interestedSkill.id, pageSize: 100 })).data.filter((b) => b.status === 'ACTIVE' || b.status === 'UPCOMING'),
    enabled: open,
  });

  const convert = useMutation({
    mutationFn: () => {
      const input: ConvertInput = {
        ...(existing && confirmReuse ? { existingUserId: existing.userId } : {}),
        ...(teacherId ? { teacherProfileId: teacherId } : {}),
        ...(batchId ? { batchId } : {}),
      };
      if (!(existing?.studentProfileId && confirmReuse)) {
        input.studentProfile = {
          dateOfBirth: dob,
          city: city || null,
          emergencyContacts: [contact],
          guardians: guardian.name && guardian.relationship && guardian.phone ? [{ name: guardian.name, relationship: guardian.relationship, phone: guardian.phone, consent: { consentGiven: true, method: 'IN_PERSON' } }] : [],
        };
      }
      return leadsService.convert(lead.id, input);
    },
    onSuccess: async (r) => {
      setResult(r);
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  const profileIncomplete = needsProfile && (!dob || contact.name.length < 2 || contact.relationship.length < 2 || contact.phone.length < 10 || (minor && (!guardian.name || !guardian.relationship || !guardian.phone)));
  const blocked = (!!existing && !confirmReuse) || profileIncomplete;

  return (
    <Modal open={open} onClose={onClose} title={result ? 'Lead converted' : `Convert ${lead.fullName}`} size="lg">
      {result ? (
        <div className="space-y-4">
          {result.temporaryPassword ? (
            <TemporaryPasswordNotice name={lead.fullName} password={result.temporaryPassword} />
          ) : (
            <Alert tone="success">The existing account was reused; the student keeps their current password.</Alert>
          )}
          <Alert tone={result.pendingSteps.length ? 'warning' : 'success'} title={result.pendingSteps.length ? 'Pending operational steps' : 'Ready for packages'}>
            {result.pendingSteps.length ? (
              <ul className="list-disc pl-5">{result.pendingSteps.map((p) => <li key={p}>{PENDING_LABEL[p]}</li>)}</ul>
            ) : (
              'Teacher and batch are set. Packages and payments follow in a later module.'
            )}
          </Alert>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Link to={`/students/${result.studentProfileId}`} className="rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">
              Open student
            </Link>
          </div>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); convert.mutate(); }}>
          {convert.isError && <Alert tone="error">{getErrorMessage(convert.error)}</Alert>}
          {evaluation && (
            <Alert tone="info" title={`Demo evaluation: ${labelize(evaluation.evaluationStatus)}`}>
              Level: {evaluation.skillLevel}. {evaluation.recommendation}
              {evaluation.recommendedSubTeacher && <> Recommended teacher: <strong>{evaluation.recommendedSubTeacher.fullName}</strong>.</>}
            </Alert>
          )}

          {existing && (
            <Alert tone="warning" title="This phone number already belongs to someone">
              <p>
                {existing.fullName} ({existing.roles.map((r) => ROLE_LABELS[r]).join(', ') || 'no role'}). One person keeps one account.
              </p>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" className="size-4" checked={confirmReuse} onChange={(e) => setConfirmReuse(e.target.checked)} />
                Reuse this person&apos;s account{existing.studentProfileId ? ' and existing student record' : ' and add a student profile'}
              </label>
            </Alert>
          )}

          {needsProfile && (!existing || confirmReuse) && (
            <fieldset className="space-y-4 rounded-lg border border-slate-200 p-4">
              <legend className="px-1 text-sm font-semibold text-slate-700">Student details</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Date of birth" type="date" max={todayIso()} value={dob} onChange={(e) => setDob(e.target.value)} />
                <TextField label="City (optional)" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField label="Emergency contact" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                <TextField label="Relationship" value={contact.relationship} onChange={(e) => setContact({ ...contact, relationship: e.target.value })} />
                <TextField label="Phone" type="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </div>
              {minor && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <TextField label="Guardian (required, under 18)" value={guardian.name} onChange={(e) => setGuardian({ ...guardian, name: e.target.value })} />
                  <SelectField
                    label="Relationship"
                    placeholder="Select…"
                    options={GUARDIAN_RELATIONSHIPS.map((r) => ({ value: r, label: labelize(r) }))}
                    value={guardian.relationship}
                    onChange={(e) => setGuardian({ ...guardian, relationship: e.target.value as GuardianRelationship })}
                  />
                  <TextField label="Guardian phone" type="tel" value={guardian.phone} onChange={(e) => setGuardian({ ...guardian, phone: e.target.value })} />
                </div>
              )}
            </fieldset>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Teacher (optional)"
              placeholder="Decide later"
              hint="Only active teachers qualified for the skill."
              options={(teachers.data?.data ?? []).map((t) => ({ value: t.id, label: `${t.fullName}${t.id === evaluation?.recommendedSubTeacher?.teacherProfileId ? ' (recommended)' : ''}` }))}
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
            />
            <SelectField
              label="Batch (optional)"
              placeholder="Decide later"
              hint="Upcoming or active batches for this skill."
              options={(batches.data ?? []).map((b) => ({ value: b.id, label: `${b.name} · ${b.primaryTeacher.fullName}` }))}
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
            />
          </div>
          <p className="text-xs text-slate-500">
            Everything is saved in one step: if any part fails, nothing is created and the lead stays &quot;Demo done&quot;. Packages and payments are handled in a later module.
          </p>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={convert.isPending} disabled={blocked}>Convert to student</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
