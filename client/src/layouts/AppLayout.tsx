import {
  BarChart3,
  CalendarDays,
  BookOpen,
  CalendarCheck,
  ChevronDown,
  CreditCard,
  GraduationCap,
  Layers,
  Megaphone,
  Package,
  Presentation,
  Receipt,
  Settings,
  UserCog,
  Video,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  UserCircle,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Logo } from '@/components/Logo';
import { useAuth } from '@/hooks/useAuth';
import type { Role, User } from '@/types/user';
import { hasAnyRole, ROLE_LABELS } from '@/utils/roles';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles?: readonly Role[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/admin', label: 'Dashboard', icon: ShieldCheck, roles: ['ADMIN'] },
  { to: '/teacher', label: 'Dashboard', icon: LayoutDashboard, roles: ['MAIN_TEACHER', 'SUB_TEACHER'] },
  { to: '/student', label: 'Dashboard', icon: LayoutDashboard, roles: ['STUDENT'] },
  { to: '/students', label: 'Students', icon: GraduationCap, roles: ['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER'] },
  { to: '/teachers', label: 'Teachers', icon: Users, roles: ['ADMIN', 'MAIN_TEACHER'] },
  { to: '/skills', label: 'Skills', icon: BookOpen, roles: ['ADMIN'] },
  { to: '/leads', label: 'Leads', icon: Megaphone, roles: ['ADMIN'] },
  { to: '/demos', label: 'Demo Management', icon: Presentation, roles: ['ADMIN', 'MAIN_TEACHER'] },
  { to: '/batches', label: 'Batches', icon: Layers, roles: ['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT'] },
  { to: '/sessions', label: 'Class Sessions', icon: CalendarDays, roles: ['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT'] },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck, roles: ['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER'] },
  { to: '/packages', label: 'Packages', icon: Package, roles: ['ADMIN'] },
  { to: '/payments', label: 'Payments', icon: CreditCard, roles: ['ADMIN'] },
  { to: '/receipts', label: 'Receipts', icon: Receipt, roles: ['ADMIN'] },
  { to: '/settings', label: 'Settings', icon: Settings, roles: ['ADMIN'] },
  { to: '/admin/users', label: 'User accounts', icon: UserCog, roles: ['ADMIN'] },
  { to: '/profile', label: 'My Profile', icon: UserCircle },
  { to: '/change-password', label: 'Change Password', icon: KeyRound },
];

/** Planned modules: shown to admins as clearly unavailable, never as working links. */
const COMING_SOON: { label: string; icon: LucideIcon }[] = [
  { label: 'Recordings', icon: Video },
  { label: 'Reports', icon: BarChart3 },
];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

function visibleNav(user: User) {
  // While a password change is pending, the API rejects everything else anyway.
  if (user.mustChangePassword) return NAV_ITEMS.filter((i) => i.to === '/change-password');
  return NAV_ITEMS.filter((i) => !i.roles || hasAnyRole(user, i.roles));
}

function Sidebar({ user, onNavigate }: { user: User; onNavigate?: () => void }) {
  return (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-4" aria-label="Main">
      <div className="mb-6 px-2">
        <Logo />
      </div>
      {visibleNav(user).map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isActive ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <Icon className="size-5 shrink-0" aria-hidden="true" />
          {label}
        </NavLink>
      ))}
      {hasAnyRole(user, ['ADMIN']) && !user.mustChangePassword && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <p className="mb-1 px-3 text-xs font-semibold tracking-wide text-slate-400 uppercase">Coming soon</p>
          <ul>
            {COMING_SOON.map(({ label, icon: Icon }) => (
              <li
                key={label}
                aria-disabled="true"
                title="Available in a later module"
                className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-400"
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                <span className="flex-1">{label}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 uppercase">Soon</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
  );
}

function UserMenu({ user }: { user: User }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-slate-100"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="grid size-8 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-800">
          {initials(user.fullName)}
        </span>
        <span className="hidden text-left sm:block">
          <span className="block text-sm font-medium leading-tight text-slate-900">{user.fullName}</span>
          <span className="block text-xs leading-tight text-slate-500">
            {user.primaryRole ? ROLE_LABELS[user.primaryRole] : ''}
          </span>
        </span>
        <ChevronDown className="size-4 text-slate-400" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-2 w-56 rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200">
          <div className="border-b border-slate-100 px-4 py-2.5 sm:hidden">
            <p className="text-sm font-medium text-slate-900">{user.fullName}</p>
            <p className="text-xs text-slate-500">{user.phone}</p>
          </div>
          {!user.mustChangePassword && (
            <Link role="menuitem" to="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
              <UserCircle className="size-4" /> My profile
            </Link>
          )}
          <Link role="menuitem" to="/change-password" onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
            <KeyRound className="size-4" /> Change password
          </Link>
          <button
            role="menuitem"
            onClick={handleLogout}
            disabled={signingOut}
            className="flex w-full items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-60"
          >
            <LogOut className="size-4" /> {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
}

export function AppLayout() {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setMobileOpen(false), [location.pathname]);

  if (!user) return null; // RequireAuth guarantees a user; this narrows the type.

  return (
    <div className="flex min-h-full">
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="sticky top-0 h-screen">
          <Sidebar user={user} />
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-3 rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
              aria-label="Close navigation"
            >
              <X className="size-5" />
            </button>
            <Sidebar user={user} onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-5" />
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
          </div>
          <UserMenu user={user} />
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
