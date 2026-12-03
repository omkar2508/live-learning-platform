import { createBrowserRouter } from 'react-router';
import { AppLayout } from '@/layouts/AppLayout';
import { AuthLayout } from '@/layouts/AuthLayout';
import { AdminDashboardPage } from '@/pages/admin/AdminDashboardPage';
import { UsersPage } from '@/pages/admin/UsersPage';
import { ChangePasswordPage } from '@/pages/auth/ChangePasswordPage';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage';
import { ForbiddenPage, NotFoundPage } from '@/pages/ErrorPages';
import { ProfilePage } from '@/pages/ProfilePage';
import { BatchDetailPage } from '@/pages/batches/BatchDetailPage';
import { BatchesPage } from '@/pages/batches/BatchesPage';
import { DemoSlotDetailPage } from '@/pages/demos/DemoSlotDetailPage';
import { DemosPage } from '@/pages/demos/DemosPage';
import { LeadDetailPage } from '@/pages/leads/LeadDetailPage';
import { LeadsPage } from '@/pages/leads/LeadsPage';
import { SessionDetailPage } from '@/pages/sessions/SessionDetailPage';
import { SessionsPage } from '@/pages/sessions/SessionsPage';
import { SkillsPage } from '@/pages/skills/SkillsPage';
import { StudentDetailPage } from '@/pages/students/StudentDetailPage';
import { StudentsPage } from '@/pages/students/StudentsPage';
import { TeacherDetailPage } from '@/pages/teachers/TeacherDetailPage';
import { TeachersPage } from '@/pages/teachers/TeachersPage';
import { StudentDashboardPage } from '@/pages/student/StudentDashboardPage';
import { TeacherDashboardPage } from '@/pages/teacher/TeacherDashboardPage';
import { AttendanceDashboardPage } from '@/pages/attendance/AttendanceDashboardPage';
import { SessionAttendancePage } from '@/pages/attendance/SessionAttendancePage';
import { PackageDetailPage } from '@/pages/packages/PackageDetailPage';
import { PackagesPage } from '@/pages/packages/PackagesPage';
import { PaymentsPage } from '@/pages/payments/PaymentsPage';
import { ReceiptsPage } from '@/pages/receipts/ReceiptsPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';
import { GuestOnly, HomeRedirect, RequireAuth, RequireRole } from './guards';

export const router = createBrowserRouter([
  {
    element: <AuthLayout />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      { path: '/reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <HomeRedirect /> },
          {
            element: <RequireRole roles={['ADMIN']} />,
            children: [
              { path: '/admin', element: <AdminDashboardPage /> },
              { path: '/admin/users', element: <UsersPage /> },
              { path: '/skills', element: <SkillsPage /> },
              { path: '/leads', element: <LeadsPage /> },
              { path: '/leads/:id', element: <LeadDetailPage /> },
              { path: '/packages', element: <PackagesPage /> },
              { path: '/packages/:id', element: <PackageDetailPage /> },
              { path: '/payments', element: <PaymentsPage /> },
              { path: '/receipts', element: <ReceiptsPage /> },
              { path: '/settings', element: <SettingsPage /> },
            ],
          },
          {
            element: <RequireRole roles={['ADMIN', 'MAIN_TEACHER']} />,
            children: [
              { path: '/demos', element: <DemosPage /> },
              { path: '/demos/:id', element: <DemoSlotDetailPage /> },
            ],
          },
          {
            // Every role reaches batches and sessions; the API scopes what each one sees.
            element: <RequireRole roles={['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT']} />,
            children: [
              { path: '/batches', element: <BatchesPage /> },
              { path: '/batches/:id', element: <BatchDetailPage /> },
              { path: '/sessions', element: <SessionsPage /> },
              { path: '/sessions/:id', element: <SessionDetailPage /> },
              // Students see their own row; teachers mark drafts; Admin finalizes (all enforced by the API).
              { path: '/sessions/:id/attendance', element: <SessionAttendancePage /> },
            ],
          },
          {
            // Sub-Teachers see only their assigned students (enforced by the API).
            element: <RequireRole roles={['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER']} />,
            children: [
              { path: '/students', element: <StudentsPage /> },
              { path: '/students/:id', element: <StudentDetailPage /> },
              { path: '/teachers/:id', element: <TeacherDetailPage /> },
              { path: '/attendance', element: <AttendanceDashboardPage /> },
            ],
          },
          {
            element: <RequireRole roles={['ADMIN', 'MAIN_TEACHER']} />,
            children: [{ path: '/teachers', element: <TeachersPage /> }],
          },
          {
            element: <RequireRole roles={['MAIN_TEACHER', 'SUB_TEACHER']} />,
            children: [{ path: '/teacher', element: <TeacherDashboardPage /> }],
          },
          {
            element: <RequireRole roles={['STUDENT']} />,
            children: [{ path: '/student', element: <StudentDashboardPage /> }],
          },
          { path: '/profile', element: <ProfilePage /> },
          { path: '/change-password', element: <ChangePasswordPage /> },
          { path: '/forbidden', element: <ForbiddenPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
