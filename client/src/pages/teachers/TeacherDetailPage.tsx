import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Camera, Pencil, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar } from '@/components/Avatar';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { Pagination } from '@/components/ui/Pagination';
import { SelectField } from '@/components/ui/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { TemporaryPasswordNotice } from '@/pages/admin/TemporaryPasswordNotice';
import { DetailList } from '@/pages/students/StudentTabs';
import { resetUserPassword, teachersService } from '@/services/academy.service';
import type { TeacherDetail, TeacherSkillRecord } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatDateTime, labelize, STATUS_TONE } from '@/utils/format';
import { can } from '@/utils/permissions';
import { ROLE_LABELS } from '@/utils/roles';
import { TeacherFormModal } from './TeacherFormModal';

function AddSkillModal({ teacher, open, onClose }: { teacher: TeacherDetail; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const skills = useSkills('ACTIVE');
  const [skillId, setSkillId] = useState('');
  const current = new Set(teacher.teacherSkills.filter((s) => s.active).map((s) => s.skill.id));
  const options = (skills.data ?? []).filter((s) => !current.has(s.id)).map((s) => ({ value: s.id, label: s.name }));
  const add = useMutation({
    mutationFn: () => teachersService.addSkill(teacher.id, skillId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['teachers'] });
      setSkillId('');
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={() => { add.reset(); onClose(); }} title="Add teaching skill">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        {add.isError && <Alert tone="error">{getErrorMessage(add.error)}</Alert>}
        {options.length === 0 && !skills.isPending ? (
          <Alert tone="info">The teacher is already qualified for every active skill.</Alert>
        ) : (
          <SelectField label="Skill" placeholder="Select a skill…" options={options} value={skillId} onChange={(e) => setSkillId(e.target.value)} />
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={add.isPending} disabled={!skillId}>Add skill</Button>
        </div>
      </form>
    </Modal>
  );
}

function SkillsTab({ teacher }: { teacher: TeacherDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'teachers:manage');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<TeacherSkillRecord | null>(null);
  const active = teacher.teacherSkills.filter((s) => s.active);
  const removed = teacher.teacherSkills.filter((s) => !s.active);

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add skill</Button>
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {active.map((s) => (
          <li key={s.id} className="flex items-center justify-between rounded-lg p-4 ring-1 ring-slate-200">
            <div>
              <p className="font-medium text-slate-900">
                {s.skill.name} {s.skill.status === 'INACTIVE' && <Badge tone="warning">Skill inactive</Badge>}
              </p>
              <p className="text-xs text-slate-500">Qualified since {formatDate(s.addedAt)}</p>
            </div>
            {canManage && (
              <Button variant="ghost" className="px-2.5 py-1 text-red-600" onClick={() => setRemoving(s)}>Remove</Button>
            )}
          </li>
        ))}
      </ul>
      {removed.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Previous qualifications</p>
          <ul className="space-y-1 text-sm text-slate-500">
            {removed.map((s) => (
              <li key={s.id}>
                {s.skill.name} · {formatDate(s.addedAt)} – {formatDate(s.removedAt)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {canManage && <AddSkillModal teacher={teacher} open={adding} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title="Remove teaching skill"
        confirmLabel="Remove"
        message={
          <>
            {teacher.fullName} will no longer be qualified for {removing?.skill.name}. The qualification history is kept. This is refused while
            they still teach students in this skill.
          </>
        }
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await teachersService.removeSkill(teacher.id, removing!.skill.id);
          await queryClient.invalidateQueries({ queryKey: ['teachers'] });
        }}
      />
    </div>
  );
}

function AssignmentsTab({ teacherId, status }: { teacherId: string; status: 'current' | 'all' }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['teachers', teacherId, 'assignments', status, page],
    queryFn: () => teachersService.listAssignments(teacherId, { status, page, pageSize: 20 }),
  });
  if (query.isPending) return <LoadingState label="Loading assignments…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.data.length === 0) {
    return <EmptyState title={status === 'current' ? 'No current students' : 'No assignment history'} description="Students are assigned from their enrollment details." />;
  }
  return (
    <>
      <DataTable
        rows={query.data.data}
        rowKey={(a) => a.id}
        columns={[
          {
            key: 'student',
            header: 'Student',
            cell: (a) => (
              <Link to={`/students/${a.student.id}`} className="font-medium text-brand-700 hover:text-brand-800">
                {a.student.fullName}
              </Link>
            ),
          },
          { key: 'skill', header: 'Skill', cell: (a) => a.skill.name },
          { key: 'since', header: 'From', cell: (a) => formatDate(a.startAt) },
          { key: 'until', header: 'Until', cell: (a) => (a.isCurrent ? <Badge tone="success">Current</Badge> : formatDate(a.endAt)) },
          { key: 'by', header: 'Assigned by', cell: (a) => a.assignedBy.fullName },
          { key: 'reason', header: 'Notes', cell: (a) => <span className="text-slate-500">{a.endReason ?? a.reason ?? '—'}</span> },
        ]}
      />
      <Pagination page={page} totalPages={query.data.meta.totalPages} total={query.data.meta.total} noun="assignment" onPageChange={setPage} />
    </>
  );
}

export function TeacherDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = can(user, 'teachers:manage');
  const [tab, setTab] = useState('profile');
  const [editing, setEditing] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);

  const query = useQuery({ queryKey: ['teachers', 'detail', id], queryFn: () => teachersService.get(id) });
  const photo = useMutation({
    mutationFn: (file: File) => teachersService.uploadPhoto(id, file),
    onSuccess: () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'photo' || q.queryKey[0] === 'teachers' }),
  });

  if (query.isPending) return <LoadingState label="Loading teacher…" />;
  if (query.isError) return <Card><ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} /></Card>;

  const teacher = query.data;
  const active = teacher.status === 'ACTIVE';
  const isSelf = user?.teacherProfile?.id === teacher.id;

  return (
    <>
      {can(user, 'teachers:read') && (
        <Link to="/teachers" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="size-4" /> Teachers
        </Link>
      )}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={teacher.fullName} size="lg" photoUrl={teacher.hasProfilePhoto ? `/teachers/${teacher.id}/photo` : null} />
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">{teacher.fullName}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span className="font-mono">{teacher.code}</span>
              <Badge tone={teacher.teacherType === 'MAIN_TEACHER' ? 'warning' : 'neutral'}>{labelize(teacher.teacherType)}</Badge>
              <Badge tone={STATUS_TONE[teacher.status]}>{labelize(teacher.status)}</Badge>
            </p>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={photoInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) photo.mutate(file);
                e.target.value = '';
              }}
            />
            <Button variant="secondary" loading={photo.isPending} onClick={() => photoInput.current?.click()}>
              <Camera className="size-4" /> Photo
            </Button>
            <Button onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>
          </div>
        )}
      </div>
      {photo.isError && <div className="mb-4"><Alert tone="error">{getErrorMessage(photo.error)}</Alert></div>}

      <Card>
        <Tabs
          tabs={[
            { id: 'profile', label: 'Profile' },
            { id: 'skills', label: 'Teaching skills' },
            { id: 'current', label: `Current students (${teacher.currentAssignments})` },
            { id: 'history', label: 'Assignment history' },
          ]}
          active={tab}
          onChange={setTab}
        />
        <TabPanel id="profile" active={tab}>
          <DetailList
            items={[
              ['Teacher ID', <span key="c" className="font-mono text-xs">{teacher.code}</span>],
              ['Phone (login)', teacher.phone],
              ['Email', teacher.email ? <>{teacher.email} <Badge tone={teacher.emailVerified ? 'success' : 'warning'}>{teacher.emailVerified ? 'Verified' : 'Unverified'}</Badge></> : null],
              ['Qualification', teacher.qualification],
              ['Teacher type', labelize(teacher.teacherType)],
              ['Joined', formatDate(teacher.createdAt)],
              ...(teacher.account
                ? ([
                    ['Roles', teacher.account.roles.map((r) => ROLE_LABELS[r]).join(', ')],
                    ['Password', teacher.account.mustChangePassword ? 'Temporary — must be changed at next sign-in' : 'Set by the teacher'],
                    ['Last sign-in', teacher.account.lastLoginAt ? formatDateTime(teacher.account.lastLoginAt) : 'Never'],
                  ] as [string, string][])
                : []),
            ]}
          />
          {tempPassword && <div className="mt-4"><TemporaryPasswordNotice name={teacher.fullName} password={tempPassword} /></div>}
          {canManage && !isSelf && (
            <div className="mt-5 flex flex-wrap gap-3">
              <Button variant={active ? 'danger' : 'primary'} onClick={() => setStatusOpen(true)}>
                {active ? 'Deactivate teacher' : 'Activate teacher'}
              </Button>
              <Button variant="secondary" onClick={() => setResetOpen(true)}>Reset password</Button>
            </div>
          )}
        </TabPanel>
        <TabPanel id="skills" active={tab}><SkillsTab teacher={teacher} /></TabPanel>
        <TabPanel id="current" active={tab}><AssignmentsTab teacherId={teacher.id} status="current" /></TabPanel>
        <TabPanel id="history" active={tab}><AssignmentsTab teacherId={teacher.id} status="all" /></TabPanel>
      </Card>

      {canManage && <TeacherFormModal teacher={teacher} open={editing} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={statusOpen}
        title={active ? 'Deactivate teacher' : 'Activate teacher'}
        tone={active ? 'danger' : 'primary'}
        confirmLabel={active ? 'Deactivate' : 'Activate'}
        reason="required"
        message={
          active ? (
            <>
              {teacher.fullName} will be signed out and cannot receive new assignments.
              {teacher.currentAssignments > 0 && (
                <p className="mt-2 font-medium text-amber-700">
                  They currently teach {teacher.currentAssignments} enrollment(s); reassign those students afterwards.
                </p>
              )}
            </>
          ) : (
            <>{teacher.fullName} will be able to sign in and receive assignments again.</>
          )
        }
        onClose={() => setStatusOpen(false)}
        onConfirm={async (reason) => {
          await teachersService.setStatus(teacher.id, { status: active ? 'INACTIVE' : 'ACTIVE', reason });
          await queryClient.invalidateQueries({ queryKey: ['teachers'] });
        }}
      />
      <ConfirmDialog
        open={resetOpen}
        title="Reset password"
        confirmLabel="Generate temporary password"
        message="A new temporary password will be shown once. The teacher is signed out everywhere and must change it at next sign-in."
        onClose={() => setResetOpen(false)}
        onConfirm={async () => {
          const { temporaryPassword } = await resetUserPassword(teacher.account!.userId);
          setTempPassword(temporaryPassword);
          await queryClient.invalidateQueries({ queryKey: ['teachers', 'detail', teacher.id] });
        }}
      />
    </>
  );
}
