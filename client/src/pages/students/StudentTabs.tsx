import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Plus, ShieldAlert, Upload, UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TextField } from '@/components/ui/TextField';
import { useAuth } from '@/hooks/useAuth';
import { resetUserPassword, studentsService } from '@/services/academy.service';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import { IDENTITY_DOCUMENT_TYPES, type IdentityDocumentType, type StudentDetail } from '@/types/academy';
import { GUARDIAN_RELATIONSHIPS, type Guardian } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { formatBytes, formatDate, formatDateTime, labelize } from '@/utils/format';
import { can } from '@/utils/permissions';
import { ROLE_LABELS } from '@/utils/roles';
import { contactSchema, guardianSchema, type GuardianForm } from '@/validations/academy.schemas';

export function DetailList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-slate-100">
      {items.map(([label, value]) => (
        <div key={label} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3 sm:gap-4">
          <dt className="text-sm text-slate-500">{label}</dt>
          <dd className="text-sm text-slate-900 sm:col-span-2">{value ?? <span className="text-slate-400">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// Refreshes every students query (list + detail) after a mutation.
const useRefreshStudents = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['students'] });
};

// ---------------------------------------------------------------------------
// Personal information
// ---------------------------------------------------------------------------

export function PersonalTab({ student }: { student: StudentDetail }) {
  const loc = student.location;
  return (
    <DetailList
      items={[
        ['Full name', student.fullName],
        ['Phone (login)', student.phone],
        ['Date of birth', `${formatDate(student.dateOfBirth)} (age ${student.age})`],
        ...(student.email !== undefined
          ? ([['Email', student.email ? <>{student.email} <Badge tone={student.emailVerified ? 'success' : 'warning'}>{student.emailVerified ? 'Verified' : 'Unverified'}</Badge></> : null]] as [string, ReactNode][])
          : []),
        ...(loc
          ? ([
              ['Area', loc.area],
              ['City', loc.city],
              ['State', loc.state],
              ['PIN code', loc.pinCode],
            ] as [string, ReactNode][])
          : []),
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Emergency contacts
// ---------------------------------------------------------------------------

const contactsFormSchema = z.object({ contacts: z.array(contactSchema).min(1, 'At least one emergency contact is required').max(3) });
type ContactsForm = z.infer<typeof contactsFormSchema>;

function EditContactsModal({ student, open, onClose }: { student: StudentDetail; open: boolean; onClose: () => void }) {
  const refresh = useRefreshStudents();
  const { register, control, handleSubmit, formState: { errors } } = useForm<ContactsForm>({
    resolver: zodResolver(contactsFormSchema),
    values: { contacts: student.emergencyContacts.map(({ name, relationship, phone }) => ({ name, relationship, phone })) },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'contacts' });
  const save = useMutation({
    mutationFn: (v: ContactsForm) =>
      studentsService.replaceEmergencyContacts(
        student.id,
        v.contacts.map((c, i) => ({ ...c, id: student.emergencyContacts[i]?.id })),
      ),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title="Edit emergency contacts" size="lg">
      <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-4">
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        {fields.map((f, i) => (
          <fieldset key={f.id} className="grid gap-3 rounded-lg border border-slate-200 p-4 sm:grid-cols-3">
            <legend className="px-1 text-sm font-semibold text-slate-700">Contact {i + 1}</legend>
            <TextField label="Name" error={errors.contacts?.[i]?.name?.message} {...register(`contacts.${i}.name`)} />
            <TextField label="Relationship" error={errors.contacts?.[i]?.relationship?.message} {...register(`contacts.${i}.relationship`)} />
            <TextField label="Phone" type="tel" error={errors.contacts?.[i]?.phone?.message} {...register(`contacts.${i}.phone`)} />
            {fields.length > 1 && (
              <div className="sm:col-span-3">
                <Button variant="ghost" className="px-2 py-1 text-red-600" onClick={() => remove(i)}>
                  Remove contact
                </Button>
              </div>
            )}
          </fieldset>
        ))}
        {errors.contacts?.root && <p className="text-sm text-red-600">{errors.contacts.root.message}</p>}
        <div className="flex flex-wrap justify-between gap-3">
          {fields.length < 3 ? (
            <Button variant="secondary" onClick={() => append({ name: '', relationship: '', phone: '' })}>
              <Plus className="size-4" /> Add contact
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-3">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save contacts
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function EmergencyContactTab({ student }: { student: StudentDetail }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const canManage = can(user, 'students:manage');
  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit contacts
          </Button>
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {student.emergencyContacts.map((c) => (
          <li key={c.id} className="rounded-lg p-4 ring-1 ring-slate-200">
            <p className="font-medium text-slate-900">{c.name}</p>
            <p className="text-sm text-slate-500">{c.relationship}</p>
            <p className="mt-2 text-sm text-slate-700">{c.phone}</p>
          </li>
        ))}
      </ul>
      {canManage && <EditContactsModal student={student} open={editing} onClose={() => setEditing(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Guardians
// ---------------------------------------------------------------------------

function GuardianModal({ student, guardian, open, onClose }: { student: StudentDetail; guardian: Guardian | null; open: boolean; onClose: () => void }) {
  const refresh = useRefreshStudents();
  const queryClient = useQueryClient();
  const { register, handleSubmit, formState: { errors } } = useForm<GuardianForm>({
    resolver: zodResolver(guardianSchema),
    values: {
      name: guardian?.name ?? '',
      relationship: guardian?.relationship ?? ('' as GuardianForm['relationship']),
      phone: guardian?.phone ?? '',
      email: guardian?.email ?? '',
      consentGiven: guardian?.consentMetadata?.consentGiven === true,
    },
  });
  const save = useMutation({
    mutationFn: (v: GuardianForm) => {
      const input = {
        name: v.name,
        relationship: v.relationship,
        phone: v.phone,
        email: v.email || null,
        consent: { consentGiven: v.consentGiven, method: 'IN_PERSON' as const },
      };
      return guardian ? studentsService.updateGuardian(student.id, guardian.id, input) : studentsService.addGuardian(student.id, input);
    },
    onSuccess: async () => {
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ['guardians', student.id] });
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={() => { save.reset(); onClose(); }} title={guardian ? 'Edit guardian' : 'Add guardian'}>
      <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-4">
        {save.isError && <Alert tone="error">{getErrorMessage(save.error)}</Alert>}
        <TextField label="Name" error={errors.name?.message} {...register('name')} />
        <SelectField
          label="Relationship"
          placeholder="Select…"
          options={GUARDIAN_RELATIONSHIPS.map((r) => ({ value: r, label: labelize(r) }))}
          error={errors.relationship?.message}
          {...register('relationship')}
        />
        <TextField label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />
        <TextField label="Email (optional)" type="email" error={errors.email?.message} {...register('email')} />
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="size-4 rounded border-slate-300" {...register('consentGiven')} />
          Guardian has given consent (recorded in person)
        </label>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {guardian ? 'Save' : 'Add guardian'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function GuardiansTab({ student }: { student: StudentDetail }) {
  const { user } = useAuth();
  const refresh = useRefreshStudents();
  const queryClient = useQueryClient();
  const canManage = can(user, 'students:manage');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Guardian | null | 'new'>(null);
  const [removing, setRemoving] = useState<Guardian | null>(null);

  const all = useQuery({
    queryKey: ['guardians', student.id, 'all'],
    queryFn: () => studentsService.listGuardians(student.id, true),
    enabled: canManage && showInactive,
  });
  const guardians = canManage && showInactive ? (all.data ?? []) : (student.guardians ?? []);
  const activeCount = (student.guardians ?? []).length;

  return (
    <div className="space-y-4">
      {student.isMinor && activeCount < 1 && <Alert tone="error">This student is under 18 and must have a guardian.</Alert>}
      {student.isMinor && <Alert tone="info">This student is under 18. At least one active guardian is always required.</Alert>}
      {canManage && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" className="size-4 rounded border-slate-300" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show deactivated guardians
          </label>
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Add guardian
          </Button>
        </div>
      )}
      {guardians.length === 0 ? (
        <EmptyState icon={<UserRound className="size-6" />} title="No guardians" description="Guardians are required for students under 18." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {guardians.map((g) => (
            <li key={g.id} className={`rounded-lg p-4 ring-1 ring-slate-200 ${g.active === false ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-slate-900">{g.name}</p>
                  <p className="text-sm text-slate-500">{labelize(g.relationship)}</p>
                </div>
                {g.active === false ? <Badge>Deactivated</Badge> : g.consentMetadata?.consentGiven === true ? <Badge tone="success">Consent recorded</Badge> : <Badge tone="warning">No consent</Badge>}
              </div>
              <p className="mt-2 text-sm text-slate-700">{g.phone}</p>
              {g.email && <p className="text-sm text-slate-700">{g.email}</p>}
              {g.active === false && g.deactivationReason && <p className="mt-1 text-xs text-slate-500">Reason: {g.deactivationReason}</p>}
              {canManage && g.active !== false && (
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" className="px-3 py-1.5" onClick={() => setEditing(g)}>
                    Edit
                  </Button>
                  <Button variant="ghost" className="px-3 py-1.5 text-red-600" onClick={() => setRemoving(g)}>
                    Deactivate
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && editing && (
        <GuardianModal student={student} guardian={editing === 'new' ? null : editing} open onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={!!removing}
        title="Deactivate guardian"
        confirmLabel="Deactivate"
        reason="required"
        message={<>{removing?.name} will no longer be an active guardian. The record and consent history are kept.</>}
        onClose={() => setRemoving(null)}
        onConfirm={async (reason) => {
          await studentsService.deactivateGuardian(student.id, removing!.id, reason);
          await refresh();
          await queryClient.invalidateQueries({ queryKey: ['guardians', student.id] });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Identity documents
// ---------------------------------------------------------------------------

export function DocumentsTab({ student }: { student: StudentDetail }) {
  const { user } = useAuth();
  const refresh = useRefreshStudents();
  const canManage = can(user, 'student-documents:manage');
  const [documentType, setDocumentType] = useState<IdentityDocumentType>('AADHAAR');
  const [file, setFile] = useState<File | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: () => studentsService.uploadDocument(student.id, documentType, file!),
    onSuccess: async () => {
      setFile(null);
      await refresh();
    },
  });

  const download = async (id: string, name: string) => {
    setDownloadError(null);
    try {
      const blob = await studentsService.downloadDocument(student.id, id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setDownloadError(getErrorMessage(err));
    }
  };

  const docs = student.documents ?? [];

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Restricted information">
        Identity documents are visible only to administrators and Main Teachers. Every download is recorded in the audit log.
      </Alert>
      {downloadError && <Alert tone="error">{downloadError}</Alert>}

      {canManage && (
        <form
          className="grid gap-3 rounded-lg p-4 ring-1 ring-slate-200 sm:grid-cols-[auto_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            upload.mutate();
          }}
        >
          <SelectField
            label="Document type"
            options={IDENTITY_DOCUMENT_TYPES.map((t) => ({ value: t, label: labelize(t) }))}
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as IdentityDocumentType)}
          />
          <div>
            <label htmlFor="doc-file" className="mb-1.5 block text-sm font-medium text-slate-700">
              File (PDF, JPEG or PNG, max 5 MB)
            </label>
            <input
              id="doc-file"
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </div>
          <Button type="submit" loading={upload.isPending} disabled={!file}>
            <Upload className="size-4" /> Upload
          </Button>
          {upload.isError && (
            <div className="sm:col-span-3">
              <Alert tone="error">{getErrorMessage(upload.error)}</Alert>
            </div>
          )}
        </form>
      )}

      {docs.length === 0 ? (
        <EmptyState icon={<FileText className="size-6" />} title="No identity documents" description="Only collect identity documents when the business requires them." />
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                <ShieldAlert className="size-5 text-slate-400" aria-hidden="true" />
                <div>
                  <p className="font-medium text-slate-900">
                    {labelize(d.documentType)} {d.revoked && <Badge>Revoked</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">
                    {d.fileName} · {formatBytes(d.sizeBytes)} · uploaded {formatDate(d.uploadedAt)}
                    {d.revokeReason && ` · revoked: ${d.revokeReason}`}
                  </p>
                </div>
              </div>
              {!d.revoked && (
                <div className="flex gap-2">
                  <Button variant="secondary" className="px-3 py-1.5" onClick={() => download(d.id, d.fileName)}>
                    <Download className="size-4" /> Download
                  </Button>
                  {canManage && (
                    <Button variant="ghost" className="px-3 py-1.5 text-red-600" onClick={() => setRevoking(d.id)}>
                      Revoke
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!revoking}
        title="Revoke document"
        confirmLabel="Revoke"
        reason="required"
        message="The document will no longer be accessible to Main Teachers or downloadable. The record is retained."
        onClose={() => setRevoking(null)}
        onConfirm={async (reason) => {
          await studentsService.revokeDocument(student.id, revoking!, reason);
          await refresh();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account information (Admin)
// ---------------------------------------------------------------------------

export function AccountTab({ student }: { student: StudentDetail }) {
  const refresh = useRefreshStudents();
  const [statusOpen, setStatusOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const account = student.account!;
  const otherRoles = account.roles.filter((r) => r !== 'STUDENT');
  const active = student.status === 'ACTIVE';

  return (
    <div className="space-y-5">
      <DetailList
        items={[
          ['Account status', <Badge key="s" tone={active ? 'success' : 'neutral'}>{labelize(student.status)}</Badge>],
          ['Roles', account.roles.map((r) => ROLE_LABELS[r]).join(', ')],
          ['Password', account.mustChangePassword ? 'Temporary password — must be changed at next sign-in' : 'Set by the user'],
          ['Last sign-in', account.lastLoginAt ? formatDateTime(account.lastLoginAt) : 'Never'],
          ['Account created', formatDateTime(account.userCreatedAt)],
        ]}
      />
      {tempPassword && <TemporaryPasswordNotice name={student.fullName} password={tempPassword} />}
      <div className="flex flex-wrap gap-3">
        <Button variant={active ? 'danger' : 'primary'} onClick={() => setStatusOpen(true)}>
          {active ? 'Deactivate account' : 'Reactivate account'}
        </Button>
        <Button variant="secondary" onClick={() => setResetOpen(true)}>
          Reset password
        </Button>
      </div>
      <ConfirmDialog
        open={statusOpen}
        title={active ? 'Deactivate account' : 'Reactivate account'}
        tone={active ? 'danger' : 'primary'}
        confirmLabel={active ? 'Deactivate' : 'Reactivate'}
        reason="required"
        message={
          <>
            {active ? 'The student will be signed out everywhere and cannot sign in.' : 'The student will be able to sign in again.'}
            {otherRoles.length > 0 && (
              <p className="mt-2 font-medium text-amber-700">
                This account also has the role(s) {otherRoles.map((r) => ROLE_LABELS[r]).join(', ')} — account status applies to all of them.
              </p>
            )}
          </>
        }
        onClose={() => setStatusOpen(false)}
        onConfirm={async (reason) => {
          await studentsService.setStatus(student.id, { status: active ? 'INACTIVE' : 'ACTIVE', reason });
          await refresh();
        }}
      />
      <ConfirmDialog
        open={resetOpen}
        title="Reset password"
        confirmLabel="Generate temporary password"
        message="A new temporary password will be generated and shown once. The student is signed out everywhere and must choose a new password at next sign-in."
        onClose={() => setResetOpen(false)}
        onConfirm={async () => {
          const { temporaryPassword } = await resetUserPassword(account.userId);
          setTempPassword(temporaryPassword);
          await refresh();
        }}
      />
    </div>
  );
}

export function LoadingOrError({ query }: { query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) {
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  return null;
}
