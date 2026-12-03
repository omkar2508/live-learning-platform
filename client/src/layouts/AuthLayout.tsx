import { Outlet } from 'react-router';
import { APP_NAME, Logo } from '@/components/Logo';

export function AuthLayout() {
  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-brand-800 p-10 text-white lg:flex">
        <Logo inverted />
        <div className="relative z-10 max-w-md">
          <h1 className="text-3xl font-semibold leading-tight">Teach, learn and grow — live.</h1>
          <p className="mt-3 text-brand-100">
            One place to run classes, students and teachers across Bharatanatyam and more.
          </p>
        </div>
        <p className="text-sm text-brand-200">© {new Date().getFullYear()} {APP_NAME}</p>
        <div className="absolute -right-24 -bottom-24 size-96 rounded-full bg-brand-700/60" aria-hidden="true" />
        <div className="absolute -right-8 top-24 size-40 rounded-full bg-brand-600/40" aria-hidden="true" />
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
