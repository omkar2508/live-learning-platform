import { useQuery } from '@tanstack/react-query';
import { GraduationCap, Presentation } from 'lucide-react';
import { UpcomingSessions } from '@/components/UpcomingSessions';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { ProfileDetails } from '@/components/ProfileDetails';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useMyProfile } from '@/hooks/useProfile';
import { teachersService } from '@/services/academy.service';
import { getErrorMessage } from '@/utils/errors';
import { formatDate } from '@/utils/format';

function MyStudents({ teacherProfileId }: { teacherProfileId: string }) {
  const query = useQuery({
    queryKey: ['teachers', teacherProfileId, 'assignments', 'current', 1],
    queryFn: () => teachersService.listAssignments(teacherProfileId, { status: 'current', pageSize: 50 }),
  });
  if (query.isPending) return <LoadingState label="Loading students…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.data.length === 0) {
    return (
      <EmptyState
        icon={<GraduationCap className="size-6" />}
        title="No students assigned yet"
        description="Students appear here once an administrator assigns them to you."
      />
    );
  }
  return (
    <ul className="divide-y divide-slate-100">
      {query.data.data.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-3 py-3">
          <div>
            <Link to={`/students/${a.student.id}`} className="font-medium text-brand-700 hover:text-brand-800">
              {a.student.fullName}
            </Link>
            <p className="text-xs text-slate-500">Since {formatDate(a.startAt)}</p>
          </div>
          <Badge tone="brand">{a.skill.name}</Badge>
        </li>
      ))}
    </ul>
  );
}

export function TeacherDashboardPage() {
  const profile = useMyProfile();
  const firstName = profile.data?.fullName.split(' ')[0];
  const teacherProfileId = profile.data?.teacherProfile?.id;

  return (
    <>
      <PageHeader
        title={firstName ? `Welcome, ${firstName}` : 'Welcome'}
        description={
          profile.data?.teacherProfile?.isMainTeacher
            ? 'Main Teacher — you have elevated academic permissions.'
            : 'Your teaching workspace.'
        }
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="My profile" className="lg:col-span-3">
          {profile.isPending ? (
            <LoadingState label="Loading profile…" />
          ) : profile.isError ? (
            <ErrorState message={getErrorMessage(profile.error)} onRetry={() => profile.refetch()} />
          ) : (
            <ProfileDetails user={profile.data} />
          )}
        </Card>
        <div className="space-y-6 lg:col-span-2">
          <Card title="My students" description="Your current enrollment assignments.">
            {teacherProfileId ? <MyStudents teacherProfileId={teacherProfileId} /> : <LoadingState />}
          </Card>
          <Card title="My upcoming sessions" description="Sessions you teach, including ones you cover as a substitute." actions={<Link to="/sessions" className="text-sm font-semibold text-brand-700">Calendar</Link>}>
            {teacherProfileId ? <UpcomingSessions teacherProfileId={teacherProfileId} emptyText="No sessions in the next two weeks." /> : <LoadingState />}
          </Card>
          {profile.data?.teacherProfile?.isMainTeacher && (
            <Card title="Demos" description="Demos you conduct and evaluate.">
              <Link to="/demos" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"><Presentation className="size-4" /> Open my demo calendar</Link>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
