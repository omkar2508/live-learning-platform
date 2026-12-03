import { Link } from 'react-router';
import { useAuth } from '@/hooks/useAuth';
import { homePathFor } from '@/utils/roles';

function ErrorScreen({ code, title, message }: { code: string; title: string; message: string }) {
  const { user } = useAuth();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <p className="text-sm font-semibold text-brand-700">{code}</p>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">{title}</h1>
      <p className="mt-2 max-w-md text-sm text-slate-500">{message}</p>
      <Link
        to={user ? homePathFor(user) : '/login'}
        className="mt-6 rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800"
      >
        {user ? 'Go to my dashboard' : 'Go to sign in'}
      </Link>
    </div>
  );
}

export function ForbiddenPage() {
  return <ErrorScreen code="403" title="Access denied" message="You do not have permission to view this page." />;
}

export function NotFoundPage() {
  return <ErrorScreen code="404" title="Page not found" message="The page you are looking for does not exist." />;
}
