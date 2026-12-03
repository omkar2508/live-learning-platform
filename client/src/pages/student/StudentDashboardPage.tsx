import { useQuery } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { UpcomingSessions } from '@/components/UpcomingSessions';
import { PageHeader } from '@/components/PageHeader';
import { ProfileDetails } from '@/components/ProfileDetails';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useMyProfile } from '@/hooks/useProfile';
import { studentsService } from '@/services/academy.service';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, labelize } from '@/utils/format';
import { StudentAttendanceHistory, StudentPackages } from '@/pages/students/StudentAttendanceTab';

function MyEnrollments({ studentProfileId }: { studentProfileId: string }) {
  const query = useQuery({
    queryKey: ['students', 'enrollments', studentProfileId],
    queryFn: () => studentsService.listEnrollments(studentProfileId),
  });
  if (query.isPending) return <LoadingState label="Loading enrollments…" />;
  if (query.isError) return <ErrorState message={getErrorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) {
    return <EmptyState icon={<BookOpen className="size-6" />} title="No enrollments yet" description="Your academy will enroll you in a skill." />;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {query.data.map((e) => (
        <li key={e.id} className="py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-slate-900">{e.skill.name}</span>
            <Badge tone={e.status === 'ACTIVE' ? 'success' : 'neutral'}>{labelize(e.status)}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Since {formatDate(e.enrolledAt)} · Teacher: {e.currentTeacher?.fullName ?? 'to be assigned'}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function StudentDashboardPage() {
  const profile = useMyProfile();
  const firstName = profile.data?.fullName.split(' ')[0];
  const studentProfileId = profile.data?.studentProfile?.id;

  return (
    <>
      <PageHeader title={firstName ? `Welcome, ${firstName}` : 'Welcome'} description="Your learning space." />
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
          <Card title="My skills">{studentProfileId ? <MyEnrollments studentProfileId={studentProfileId} /> : <LoadingState />}</Card>
          <Card title="My packages" description="Units left and validity for each skill.">{studentProfileId ? <StudentPackages studentProfileId={studentProfileId} compact /> : <LoadingState />}</Card>
          <Card title="Upcoming classes" description="Join opens shortly before each class.">
            <UpcomingSessions emptyText="Classes appear here once you are placed in a batch." />
          </Card>
        </div>
      </div>
      {studentProfileId && (
        <Card title="My attendance" className="mt-6">
          <StudentAttendanceHistory studentProfileId={studentProfileId} pageSize={10} />
        </Card>
      )}
    </>
  );
}
