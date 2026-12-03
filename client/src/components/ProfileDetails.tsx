import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import type { User } from '@/types/user';
import { ROLE_LABELS } from '@/utils/roles';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-sm text-slate-900 sm:col-span-2">{children}</dd>
    </div>
  );
}

const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Read-only summary of the signed-in user's identity and role profiles. */
export function ProfileDetails({ user }: { user: User }) {
  return (
    <dl className="divide-y divide-slate-100">
      <Row label="Full name">{user.fullName}</Row>
      <Row label="Phone">{user.phone}</Row>
      <Row label="Email">
        {user.email ? (
          <span className="flex flex-wrap items-center gap-2">
            {user.email}
            <Badge tone={user.emailVerified ? 'success' : 'warning'}>{user.emailVerified ? 'Verified' : 'Unverified'}</Badge>
          </span>
        ) : (
          <span className="text-slate-400">Not provided</span>
        )}
      </Row>
      <Row label="Roles">
        <span className="flex flex-wrap gap-1.5">
          {user.roles.map((r) => (
            <Badge key={r} tone="brand">
              {ROLE_LABELS[r]}
            </Badge>
          ))}
        </span>
      </Row>
      {user.teacherProfile && (
        <Row label="Qualification">{user.teacherProfile.qualification || <span className="text-slate-400">Not provided</span>}</Row>
      )}
      {user.studentProfile && (
        <>
          <Row label="Date of birth">
            {formatDate(user.studentProfile.dateOfBirth)}
            {user.studentProfile.isMinor && (
              <span className="ml-2">
                <Badge>Minor</Badge>
              </span>
            )}
          </Row>
          <Row label="Address">
            {[user.studentProfile.location.area, user.studentProfile.location.city, user.studentProfile.location.state, user.studentProfile.location.pinCode]
              .filter(Boolean)
              .join(', ') || <span className="text-slate-400">Not provided</span>}
          </Row>
          {user.studentProfile.guardians.length > 0 && (
            <Row label="Guardians">
              <ul className="space-y-1">
                {user.studentProfile.guardians.map((g) => (
                  <li key={g.id}>
                    {g.name} <span className="text-slate-500">· {g.relationship.replace('_', ' ').toLowerCase()} · {g.phone}</span>
                  </li>
                ))}
              </ul>
            </Row>
          )}
          <Row label="Emergency contacts">
            <ul className="space-y-1">
              {user.studentProfile.emergencyContacts.map((c) => (
                <li key={c.id}>
                  {c.name} <span className="text-slate-500">· {c.relationship} · {c.phone}</span>
                </li>
              ))}
            </ul>
          </Row>
        </>
      )}
    </dl>
  );
}
