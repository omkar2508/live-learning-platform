import { Navigate, Outlet, useLocation } from 'react-router';
import { LoadingState } from '@/components/ui/States';
import { useAuth } from '@/hooks/useAuth';
import type { Role } from '@/types/user';
import { hasAnyRole, homePathFor } from '@/utils/roles';

function FullScreenLoader() {
  return (
    <div className="grid min-h-full place-items-center">
      <LoadingState label="Checking your session…" />
    </div>
  );
}

/** Requires a signed-in user. Users with a temporary password are held on /change-password. */
export function RequireAuth() {
  const { status, user } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'unauthenticated' || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <Outlet />;
}

/**
 * UX-level role gate. The API enforces the same rules independently, so hiding a
 * route here is never the only protection.
 */
export function RequireRole({ roles }: { roles: readonly Role[] }) {
  const { user } = useAuth();
  if (!hasAnyRole(user, roles)) return <Navigate to="/forbidden" replace />;
  return <Outlet />;
}

/** Login/forgot-password pages redirect signed-in users to their dashboard. */
export function GuestOnly() {
  const { status, user } = useAuth();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'authenticated' && user) return <Navigate to={homePathFor(user)} replace />;
  return <Outlet />;
}

export function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? homePathFor(user) : '/login'} replace />;
}
