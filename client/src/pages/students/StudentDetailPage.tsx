import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Camera, Pencil } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar } from '@/components/Avatar';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/Tabs';
import { useAuth } from '@/hooks/useAuth';
import { studentsService } from '@/services/academy.service';
import type { StudentDetail } from '@/types/academy';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize, STATUS_TONE } from '@/utils/format';
import { can } from '@/utils/permissions';
import { EnrollmentsTab } from './EnrollmentsTab';
import { StudentAttendanceTab } from './StudentAttendanceTab';
import { EditStudentModal } from './StudentFormModal';
import { AccountTab, DetailList, DocumentsTab, EmergencyContactTab, GuardiansTab, PersonalTab } from './StudentTabs';

/** Tabs follow what the server returned: hidden sections are absent from the payload. */
function tabsFor(student: StudentDetail): TabItem[] {
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'personal', label: 'Personal information' },
    { id: 'emergency', label: 'Emergency contact' },
    ...(student.guardians !== undefined ? [{ id: 'guardians', label: 'Guardian information' }] : []),
    { id: 'enrollments', label: 'Enrollments' },
    { id: 'attendance', label: 'Packages & attendance' },
    ...(student.documents !== undefined ? [{ id: 'documents', label: 'Documents' }] : []),
    ...(student.account !== undefined ? [{ id: 'account', label: 'Account information' }] : []),
  ];
}

function PhotoUpload({ studentId }: { studentId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: (file: File) => studentsService.uploadPhoto(studentId, file),
    onSuccess: () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'photo' || q.queryKey[0] === 'students' }),
  });
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
          e.target.value = '';
        }}
      />
      <Button variant="secondary" loading={upload.isPending} onClick={() => input.current?.click()}>
        <Camera className="size-4" /> Photo
      </Button>
      {upload.isError && <p className="text-sm text-red-600">{getErrorMessage(upload.error)}</p>}
    </>
  );
}

function OverviewTab({ student }: { student: StudentDetail }) {
  const active = student.enrollments.filter((e) => e.status === 'ACTIVE');
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <DetailList
        items={[
          ['Student ID', <span key="c" className="font-mono text-xs">{student.code}</span>],
          ['Phone', student.phone],
          ['Age', `${student.age}${student.isMinor ? ' (minor)' : ''}`],
          ['Account status', <Badge key="s" tone={STATUS_TONE[student.status]}>{labelize(student.status)}</Badge>],
          ['Registered', formatDate(student.createdAt)],
          ...(student.location?.city ? ([['City', student.location.city]] as [string, string][]) : []),
        ]}
      />
      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Active enrollments</p>
        {active.length === 0 ? (
          <p className="text-sm text-slate-500">No active enrollments.</p>
        ) : (
          <ul className="space-y-2">
            {active.map((e) => (
              <li key={e.id} className="flex items-center justify-between rounded-lg p-3 text-sm ring-1 ring-slate-200">
                <span className="font-medium">{e.skill.name}</span>
                <span className="text-slate-500">{e.currentTeacher ? e.currentTeacher.fullName : 'No teacher yet'}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-slate-400">Batches, packages, attendance and payments will appear here in later modules.</p>
      </div>
    </div>
  );
}

export function StudentDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const canManage = can(user, 'students:manage');
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);

  const query = useQuery({ queryKey: ['students', 'detail', id], queryFn: () => studentsService.get(id) });
  const tabs = useMemo(() => (query.data ? tabsFor(query.data) : []), [query.data]);

  if (query.isPending) return <LoadingState label="Loading student…" />;
  if (query.isError) {
    return (
      <Card>
        <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />
      </Card>
    );
  }

  const student = query.data;
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'overview';

  return (
    <>
      <Link to="/students" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
        <ArrowLeft className="size-4" /> Students
      </Link>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={student.fullName} size="lg" photoUrl={student.hasProfilePhoto ? `/students/${student.id}/photo` : null} />
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">{student.fullName}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span className="font-mono">{student.code}</span>
              <Badge tone={STATUS_TONE[student.status]}>{labelize(student.status)}</Badge>
              {student.isMinor && <Badge>Minor</Badge>}
            </p>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <PhotoUpload studentId={student.id} />
            <Button onClick={() => setEditing(true)}>
              <Pencil className="size-4" /> Edit
            </Button>
          </div>
        )}
      </div>

      {student.view === 'assigned' && (
        <div className="mb-4">
          <Alert tone="info">You see this student because they are assigned to you. Contact details are limited to what you need to teach.</Alert>
        </div>
      )}

      <Card>
        <Tabs tabs={tabs} active={activeTab} onChange={setTab} />
        <TabPanel id="overview" active={activeTab}><OverviewTab student={student} /></TabPanel>
        <TabPanel id="personal" active={activeTab}><PersonalTab student={student} /></TabPanel>
        <TabPanel id="emergency" active={activeTab}><EmergencyContactTab student={student} /></TabPanel>
        <TabPanel id="guardians" active={activeTab}><GuardiansTab student={student} /></TabPanel>
        <TabPanel id="enrollments" active={activeTab}><EnrollmentsTab student={student} /></TabPanel>
        <TabPanel id="attendance" active={activeTab}><StudentAttendanceTab studentProfileId={student.id} /></TabPanel>
        <TabPanel id="documents" active={activeTab}><DocumentsTab student={student} /></TabPanel>
        <TabPanel id="account" active={activeTab}><AccountTab student={student} /></TabPanel>
      </Card>

      {canManage && <EditStudentModal student={student} open={editing} onClose={() => setEditing(false)} />}
    </>
  );
}
