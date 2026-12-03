import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/contexts/AuthContext';
import type { Role, User } from '@/types/user';
import { RequireAuth, RequireRole } from './guards';

function makeUser(roles: Role[], overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    fullName: 'Test User',
    phone: '+919000000000',
    email: null,
    emailVerified: false,
    status: 'ACTIVE',
    roles,
    primaryRole: roles[0] ?? null,
    mustChangePassword: false,
    createdAt: '',
    updatedAt: '',
    lastLoginAt: null,
    hasProfilePhoto: false,
    adminProfile: null,
    teacherProfile: null,
    studentProfile: null,
    ...overrides,
  };
}

function renderAt(path: string, auth: Partial<AuthContextValue>) {
  const value: AuthContextValue = {
    status: 'authenticated',
    user: null,
    login: async () => makeUser([]),
    logout: async () => {},
    reloadUser: async () => {},
    setUser: () => {},
    ...auth,
  };
  const router = createMemoryRouter(
    [
      { path: '/login', element: <p>Login page</p> },
      { path: '/forbidden', element: <p>Forbidden page</p> },
      { path: '/change-password', element: <p>Change password page</p> },
      {
        element: <RequireAuth />,
        children: [
          { element: <RequireRole roles={['ADMIN']} />, children: [{ path: '/admin', element: <p>Admin area</p> }] },
          {
            element: <RequireRole roles={['MAIN_TEACHER', 'SUB_TEACHER']} />,
            children: [{ path: '/teacher', element: <p>Teacher area</p> }],
          },
          {
            element: <RequireRole roles={['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER']} />,
            children: [{ path: '/students', element: <p>Students area</p> }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <AuthContext.Provider value={value}>
      <RouterProvider router={router} />
    </AuthContext.Provider>,
  );
}

describe('route guards', () => {
  it('redirects anonymous visitors to the login page', () => {
    renderAt('/admin', { status: 'unauthenticated', user: null });
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });

  it('shows a loader while the session is being restored', () => {
    renderAt('/admin', { status: 'loading', user: null });
    expect(screen.getByText(/checking your session/i)).toBeInTheDocument();
  });

  it('allows an admin into the admin area', () => {
    renderAt('/admin', { user: makeUser(['ADMIN']) });
    expect(screen.getByText('Admin area')).toBeInTheDocument();
  });

  it('blocks a student from the admin area', () => {
    renderAt('/admin', { user: makeUser(['STUDENT']) });
    expect(screen.getByText('Forbidden page')).toBeInTheDocument();
  });

  it('allows either teacher role into the teacher area', () => {
    renderAt('/teacher', { user: makeUser(['SUB_TEACHER']) });
    expect(screen.getByText('Teacher area')).toBeInTheDocument();
  });

  it('lets staff into the students area but not students', () => {
    renderAt('/students', { user: makeUser(['SUB_TEACHER']) });
    expect(screen.getByText('Students area')).toBeInTheDocument();
  });

  it('keeps students out of the students management area', () => {
    renderAt('/students', { user: makeUser(['STUDENT']) });
    expect(screen.getByText('Forbidden page')).toBeInTheDocument();
  });

  it('holds users with a temporary password on the change-password page', () => {
    renderAt('/admin', { user: makeUser(['ADMIN'], { mustChangePassword: true }) });
    expect(screen.getByText('Change password page')).toBeInTheDocument();
  });
});
