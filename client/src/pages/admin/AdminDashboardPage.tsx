import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, BookOpen, GraduationCap, Layers, Users } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { StatCard } from '@/components/StatCard';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import { useSkills } from '@/hooks/useSkills';
import { studentsService, teachersService } from '@/services/academy.service';
import { batchesService } from '@/services/operations.service';

/** Counts come from the real list endpoints (pageSize=1 returns just the total). */
function useActiveTotal(kind: 'students' | 'teachers') {
  return useQuery({
    queryKey: [kind, 'list', { status: 'ACTIVE', count: true }],
    queryFn: async () =>
      (kind === 'students' ? await studentsService.list({ status: 'ACTIVE', pageSize: 1 }) : await teachersService.list({ status: 'ACTIVE', pageSize: 1 }))
        .meta.total,
  });
}

export function AdminDashboardPage() {
  const { user } = useAuth();
  const students = useActiveTotal('students');
  const teachers = useActiveTotal('teachers');
  const skills = useSkills('ACTIVE');
  const activeBatches = useQuery({ queryKey: ['batches', 'list', { status: 'ACTIVE', count: true }], queryFn: async () => (await batchesService.list({ status: 'ACTIVE', pageSize: 1 })).meta.total });
  const value = (q: { data?: number; isPending: boolean; isError: boolean }) => (q.isPending ? '…' : q.isError ? '!' : q.data);

  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.fullName.split(' ')[0] ?? 'Admin'}`}
        description="Overview of your academy. More statistics appear as each management module is delivered."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active students" icon={GraduationCap} value={value(students)} />
        <StatCard label="Active teachers" icon={Users} value={value(teachers)} />
        <StatCard label="Active skills" icon={BookOpen} value={skills.isPending ? '…' : skills.isError ? '!' : skills.data.length} />
        <StatCard label="Active batches" icon={Layers} value={value(activeBatches)} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Recent activity" className="lg:col-span-2">
          <EmptyState
            icon={<Activity className="size-6" />}
            title="No activity feed yet"
            description="Classes, attendance and enrolment events will appear here in later modules."
          />
        </Card>
        <Card title="Quick links">
          <ul className="space-y-3">
            {[
              { to: '/students', label: 'Manage students' },
              { to: '/teachers', label: 'Manage teachers' },
              { to: '/skills', label: 'Skill catalog' },
              { to: '/leads', label: 'Leads & follow-ups' },
              { to: '/batches', label: 'Batches' },
              { to: '/sessions', label: 'Class calendar' },
              { to: '/admin/users', label: 'User accounts' },
            ].map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800">
                  {l.label} <ArrowRight className="size-4" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
