# Architecture — Modules 1–7

Module 1 sections come first; Student & Teacher Management (Modules 2–3) are documented [at the end](#modules-23--student-and-teacher-management).

## Shape

Modular monolith: one Express API (`server/`) and one React SPA (`client/`), sharing a PostgreSQL database through Prisma. In development the Vite server proxies `/api` to the API, so the browser sees a single origin (required for the `SameSite=Strict` refresh cookie). In production, serve both behind one reverse proxy and set `TRUST_PROXY`.

```
server/src
├── app.ts / server.ts        Express wiring, graceful shutdown
├── config/                   env validation (zod), pino logger
├── database/prisma.ts        shared Prisma client
├── common/
│   ├── rbac/                 roles.ts (derive roles) · permissions.ts (role→permission) · policies.ts (relationship rules)
│   ├── audit/                append-only AuditLog writer
│   ├── mail/                 Mailer adapter (smtp | console | memory)
│   ├── storage/              private FileStorage adapter (local disk) + upload validation/streaming
│   ├── pagination.ts         shared page/pageSize + person search
│   ├── validation.ts         shared zod schemas (phone, password, email…)
│   └── errors.ts             AppError + stable error codes
├── middlewares/              authenticate · authorize · validate · upload · rate-limit · error-handler
└── modules/
    ├── auth/                 routes → controller → service; token, session, password services
    ├── users/                admin user management, user DTO mapper, identity.service (create-or-link identity)
    ├── profiles/             self-service profile
    ├── students/             student CRUD, view-projected mapper, guardians, contacts, ID documents, photo
    ├── skills/               skill catalog
    ├── enrollments/          enrollments + status history; mounts assignment/recommendation routes
    ├── assignments/          teacher assignment + recommendation services (history-preserving)
    └── teachers/             teacher CRUD, teacher skills, teacher assignments listing, photo
```

Each module keeps routes, controller, service and schemas separate. Future modules register their permissions in `common/rbac/permissions.ts`, their relationship rules in `policies.ts`, and protect routes with `authenticate()` + `requirePermissions(...)`.

## ER diagram

```mermaid
erDiagram
    users ||--o| admin_profiles : "has"
    users ||--o| teacher_profiles : "has"
    users ||--o| student_profiles : "has"
    student_profiles ||--o{ guardians : "has (≥1 if under 18)"
    student_profiles ||--|{ emergency_contacts : "has (≥1)"
    users ||--o{ auth_sessions : "signs in via"
    users ||--o{ password_reset_tokens : "requests"
    users |o--o{ audit_logs : "acts in"

    users {
        uuid id PK
        varchar full_name
        varchar phone UK "E.164 login id"
        varchar email "optional"
        timestamp email_verified_at
        text password_hash "argon2id"
        bool must_change_password
        timestamp password_changed_at
        enum status "ACTIVE|INACTIVE|SUSPENDED"
        timestamp created_at
        timestamp updated_at
        timestamp last_login_at
    }
    admin_profiles { uuid id PK
        uuid user_id FK,UK
        timestamp created_at }
    teacher_profiles { uuid id PK
        uuid user_id FK,UK
        bool is_main_teacher
        varchar qualification
        timestamp created_at }
    student_profiles { uuid id PK
        uuid user_id FK,UK
        date date_of_birth
        varchar city "+ area, state, pin_code (Module 2)"
        timestamp created_at }
    guardians { uuid id PK
        uuid student_profile_id FK
        varchar name
        enum relationship
        varchar phone
        varchar email
        jsonb consent_metadata }
    emergency_contacts { uuid id PK
        uuid student_profile_id FK
        varchar name
        varchar relationship
        varchar phone }
    auth_sessions { uuid id PK
        uuid user_id FK
        char64 refresh_token_hash
        char64 previous_token_hash
        bool remember_me
        timestamp expires_at
        timestamp revoked_at
        varchar revoked_reason }
    password_reset_tokens { uuid id PK
        uuid user_id FK
        char64 token_hash UK
        timestamp expires_at
        timestamp used_at }
    audit_logs { uuid id PK
        uuid actor_user_id FK
        enum_array actor_roles
        varchar action
        varchar entity_type
        uuid entity_id
        varchar reason
        jsonb metadata }
```

Roles are **derived** from profiles: `AdminProfile` → ADMIN; `TeacherProfile.isMainTeacher` → MAIN_TEACHER / SUB_TEACHER; `StudentProfile` → STUDENT. One person = one `users` row with any combination of profiles. The `Role` enum is persisted only as a historical snapshot on audit records.

## Authentication flow

1. **Login** — `POST /auth/login {phone, password, rememberMe}`. Phone is normalized; Argon2id verification runs even for unknown phones (timing equalization). Account status is checked only after a correct password. A `auth_sessions` row is created; the response contains a 15-minute JWT access token (claims: `sub`, `sid` only) and sets the refresh cookie `<sessionId>.<secret>` (only `sha256(secret)` is stored).
2. **Requests** — `authenticate()` verifies the JWT **and** loads the session + user on every request, so logout, suspension and password changes take effect immediately. Roles are recomputed from profiles each time.
3. **Refresh** — `POST /auth/refresh` (cookie only). The secret is rotated each time. Presenting the previous secret within 30 s (parallel tabs) gets an access token without rotation; presenting an older secret is treated as theft → the session is revoked and audited.
4. **Remember me** — persistent cookie and a 30-day sliding session; otherwise a browser-session cookie and a 12-hour absolute session.
5. **Temporary passwords** — accounts created or reset by an admin get a CSPRNG password and `mustChangePassword=true`; the API rejects everything except `/auth/me` and `/auth/change-password` until it is changed.
6. **Change password** — verifies the current password, revokes all *other* sessions, invalidates outstanding reset links.
7. **Forgot / reset** — `forgot-password` always returns the same 202. Only ACTIVE users with an admin-verified email receive a link (32-byte token, stored hashed, 30-minute expiry, newest link only). `reset-password` atomically claims the token (single use even under races), sets the password and revokes every session. Users without a verified email use admin-assisted reset.
8. **Status change** — INACTIVE/SUSPENDED revokes all sessions at once; refresh is also refused for non-active users.

The browser keeps the access token in memory only. On page load the SPA calls `/auth/refresh` to restore the session; a 401 triggers one single-flight refresh and a retry.

## Role & permission matrix

| Capability | ADMIN | MAIN_TEACHER | SUB_TEACHER | STUDENT |
|---|---|---|---|---|
| Sign in / out, change own password | ✅ | ✅ | ✅ | ✅ |
| Read & edit own profile (`/profiles/me`) | ✅ | ✅ | ✅ | ✅ (name, email) |
| Read own user record (`/users/:ownId`) | ✅ | ✅ | ✅ | ✅ |
| List / read students & teachers | ✅ | ✅ (read-only) | ❌ (assigned students — future) | ❌ |
| List / read admin accounts | ✅ | ❌ | ❌ | ❌ |
| Create users / profiles | ✅ | ❌ | ❌ | ❌ |
| Update users, guardians, contacts | ✅ | ❌ | ❌ | ❌ |
| Assign roles | ✅ (not own ADMIN) | ❌ | ❌ | ❌ |
| Activate / deactivate / suspend | ✅ (not self) | ❌ | ❌ | ❌ |
| Reset another user's password | ✅ (not self) | ❌ | ❌ | ❌ |
| Financial records | n/a in Module 1 | ❌ | ❌ | ❌ |

Enforced in three layers: route permissions (`requirePermissions`), relationship policies in services (`userPolicy.canView` / `listScope`), and explicit field whitelisting in the DTO mapper. The client route guards mirror these for UX only.

## Security controls summary

Argon2id (19 MiB, t=2) · JWT HS256 with issuer/audience, 15-min TTL · hashed, rotating refresh tokens with reuse detection · HttpOnly/SameSite=Strict/Secure cookies scoped to `/api/v1/auth` · rate limiting (login, forgot-password, all auth routes) · helmet headers (incl. `Referrer-Policy: no-referrer`, protects reset links) · CORS allow-list · 100 kB body limit · zod validation on every input · centralized error handler hiding internals · pino logs with credential redaction and request ids · append-only audit log for logins, failures, resets, role/status changes.

---

## Modules 2–3 — Student and Teacher Management

### ER diagram (new and extended tables)

```mermaid
erDiagram
    users ||--o| student_profiles : "has"
    users ||--o| teacher_profiles : "has"
    users |o--o| stored_files : "profile photo"
    student_profiles ||--o{ guardians : "has (active >=1 if under 18)"
    student_profiles ||--|{ emergency_contacts : "has (1..3)"
    student_profiles ||--o{ enrollments : "enrolls"
    student_profiles ||--o{ identity_documents : "has"
    identity_documents ||--|| stored_files : "file"
    skills ||--o{ enrollments : "taught in"
    skills ||--o{ teacher_skills : "qualifies"
    teacher_profiles ||--o{ teacher_skills : "qualified for"
    enrollments ||--o{ enrollment_status_changes : "history"
    enrollments ||--o{ teacher_assignments : "assigned"
    teacher_profiles ||--o{ teacher_assignments : "teaches"
    enrollments ||--o{ teacher_recommendations : "recommended for"
    teacher_profiles ||--o{ teacher_recommendations : "recommended"

    student_profiles { uuid id PK
        uuid user_id FK,UK
        date date_of_birth
        varchar area
        varchar city
        varchar state
        varchar pin_code }
    guardians { uuid id PK
        uuid student_profile_id FK
        timestamp deactivated_at "soft deactivation"
        uuid deactivated_by_user_id
        varchar deactivation_reason }
    skills { uuid id PK
        varchar name
        varchar slug UK "case-insensitive uniqueness"
        enum status "ACTIVE|INACTIVE" }
    enrollments { uuid id PK
        uuid student_profile_id FK
        uuid skill_id FK
        enum status "ACTIVE|INACTIVE"
        timestamp enrolled_at
        timestamp inactivated_at }
    enrollment_status_changes { uuid id PK
        uuid enrollment_id FK
        enum from_status
        enum to_status
        varchar reason
        uuid changed_by_user_id }
    teacher_skills { uuid id PK
        uuid teacher_profile_id FK
        uuid skill_id FK
        timestamp removed_at "soft removal" }
    teacher_assignments { uuid id PK
        uuid enrollment_id FK
        uuid teacher_profile_id FK
        uuid assigned_by_user_id FK
        timestamp start_at
        timestamp end_at
        uuid open_enrollment_id UK "= enrollment_id while open"
        varchar reason
        varchar end_reason }
    teacher_recommendations { uuid id PK
        uuid enrollment_id FK
        uuid recommended_teacher_profile_id FK
        uuid recommended_by_user_id FK
        enum status "PENDING|ACCEPTED|DISMISSED"
        uuid assignment_id }
    identity_documents { uuid id PK
        uuid student_profile_id FK
        uuid file_id FK,UK
        enum document_type
        timestamp revoked_at }
    stored_files { uuid id PK
        enum purpose
        varchar storage_key UK
        varchar mime_type "sniffed from bytes"
        int size_bytes
        char64 sha256 }
```

Key constraints: `UNIQUE(enrollments.student_profile_id, skill_id)`, `UNIQUE(teacher_skills.teacher_profile_id, skill_id)`, `UNIQUE(teacher_assignments.open_enrollment_id)` plus the CHECK `teacher_assignments_open_consistency_chk` (open ⇔ `end_at IS NULL` ⇔ `open_enrollment_id = enrollment_id`, NULL-safe; see migration `20261126130000_fix_assignment_open_check`) and `teacher_assignments_period_chk` (`end_at >= start_at`). These three together enforce **at most one open teacher assignment per enrollment** in the database itself. Nothing in these modules is hard-deleted: guardians, teacher skills and ID documents are deactivated/removed/revoked; enrollments change status with an append-only history; assignments are closed.

Profile photos moved from `student_profiles.profile_photo` (never populated) to `users.profile_photo_file_id`, because a photo belongs to the person and teachers need one too.

### Role and permission matrix (Modules 1–3)

| Capability | Admin | Main Teacher | Sub-Teacher | Student |
|---|---|---|---|---|
| List / view students | All (full view) | All (staff view) | **Only with an open assignment** (assigned view) | Own record only |
| Student email, location, guardians | ✅ | ✅ | ❌ | Own |
| Student identity documents (view/download, audited) | ✅ | ✅ (non-revoked) | ❌ | ❌ |
| Upload / revoke identity documents | ✅ | ❌ | ❌ | ❌ |
| Create / edit students, contacts, guardians | ✅ | ❌ | ❌ | Own name, email, address only |
| Activate / deactivate students and teachers | ✅ (not self) | ❌ | ❌ | ❌ |
| Skill catalog: read | ✅ | ✅ | ✅ | ✅ |
| Skill catalog: create / edit / activate | ✅ | ❌ | ❌ | ❌ |
| Enrollments: create / activate / deactivate | ✅ | ❌ | ❌ | ❌ |
| Enrollments: view | ✅ | ✅ | Only the ones they teach | Own |
| Teachers: list / view | ✅ | ✅ | Own profile only | ❌ |
| Teachers: create / edit / skills / photo | ✅ | ❌ | ❌ | ❌ |
| Teacher assignment: view history | ✅ | ✅ | For enrollments they teach | ❌ |
| Teacher assignment: assign / change / end | ✅ | ❌ | ❌ | ❌ |
| Recommend a teacher | ❌ (decides instead) | ✅ | ❌ | ❌ |
| Accept / dismiss recommendation | ✅ | ❌ | ❌ | ❌ |
| Reset passwords | ✅ (not self) | ❌ | ❌ | ❌ |
| Financial records | Later modules | ❌ | ❌ | ❌ |

### Student creation workflow

1. Admin submits `POST /students` (identity, DOB, address, emergency contact, guardian(s), skill ids).
2. Zod validates input (E.164 phone, PIN code, past DOB, ≥1 emergency contact, minor ⇒ guardian, unique skill ids).
3. `identity.service.prepareIdentity` looks up the phone:
   - unknown phone → a new User is prepared and a CSPRNG temporary password is hashed (outside the transaction);
   - phone already has a StudentProfile → `409 PHONE_ALREADY_EXISTS`;
   - phone belongs to someone else (e.g. a teacher) → `409 EXISTING_USER_CONFIRMATION_REQUIRED` with the person's name and roles. The UI asks the admin to confirm, then resubmits with `existingUserId`, and the profile is attached to the same User (existing password kept).
4. One transaction: User (or existing user) → StudentProfile → emergency contacts → guardians (consent recorded with `recordedByUserId` = admin) → for each skill: verify ACTIVE, create Enrollment + first `EnrollmentStatusChange` → AuditLog `student.created`. Any failure (e.g. an inactive skill) rolls everything back.
5. The response returns the student (full view) and the temporary password **once**. The student signs in with phone + temporary password and is forced to change it (Module 1).

### Teacher creation workflow

1. Admin submits `POST /teachers` (identity, teacher type, qualification, ≥1 skill).
2. Same create-or-link identity step as for students (`teacherProfile` kind).
3. One transaction: User → TeacherProfile (`isMainTeacher` from teacher type) → TeacherSkill per skill (skill must be ACTIVE; a removed qualification is reactivated rather than duplicated) → AuditLog `teacher.created`.
4. Temporary password shown once; first login forces a password change.

### Teacher assignment workflow

1. (Optional) A Main Teacher recommends a teacher for an enrollment (`POST /enrollments/:id/recommendations`). This only creates a PENDING recommendation; the assignment is untouched.
2. The Admin assigns or changes the teacher (`POST /enrollments/:id/teacher-assignments`, optionally with `recommendationId`). In one transaction:
   1. `SELECT … FOR UPDATE` locks the enrollment row (serializes concurrent changes);
   2. the enrollment must be ACTIVE;
   3. the teacher's account must be ACTIVE and hold an active TeacherSkill for the enrollment's skill (and must not be the student themself);
   4. if the same teacher is already current → `409 ALREADY_ASSIGNED`;
   5. the current assignment (if any) is closed: `end_at = now`, `ended_by`, `end_reason`, `open_enrollment_id = NULL`;
   6. a new assignment is inserted with `open_enrollment_id = enrollment_id`;
   7. the recommendation (if given) becomes ACCEPTED and is linked to the new assignment;
   8. AuditLog `teacher_assignment.assigned` / `.reassigned` with previous/new teacher ids.
3. If two requests still race, the unique `open_enrollment_id` index makes one fail (`409`), so two open assignments can never coexist.
4. Deactivating an enrollment closes its open assignment in the same transaction. Ending an assignment explicitly is also possible. History rows are never edited away, so future session records can reference the teacher who actually taught.
5. Access follows the current relationship: a Sub-Teacher sees a student only while an assignment is open, and loses access as soon as it is closed.

### Private files

`common/storage` stores bytes under `STORAGE_DIR` (default `server/storage/`, gitignored) with server-generated keys. Uploads go through multer (memory, hard size cap), then the file type is **sniffed from magic bytes** (the client MIME type is ignored), checked against per-purpose rules (documents: PDF/JPEG/PNG ≤ 5 MB; photos: JPEG/PNG/WebP ≤ 2 MB), hashed (SHA-256) and recorded in `stored_files`. If the surrounding transaction fails, the written blob is deleted. Files are streamed only by authorized endpoints with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. Swapping in object storage means implementing the `FileStorage` interface.

---

## Modules 4–5 — Leads & Demos, Batches & Scheduling

New code: `modules/leads` (+ `conversion.service.ts`), `modules/demos`, `modules/batches`, `modules/scheduling` (schedules, session generation, sessions), `jobs/scheduler.ts`, `modules/teachers/teacher-eligibility.ts` (shared "active + qualified [+ main/sub]" rule) and `utils/time.ts` (Intl-based time-zone conversion).

### ER diagram

```mermaid
erDiagram
    lead_sources ||--o{ leads : "source"
    skills ||--o{ leads : "interested in"
    leads ||--o{ lead_interactions : "follow-ups (append-only)"
    leads ||--o{ lead_status_changes : "history"
    leads ||--o{ demo_bookings : "booked into"
    leads |o--o| student_profiles : "converted to"
    leads |o--o| enrollments : "converted enrollment"
    skills ||--o{ demo_slots : "for"
    teacher_profiles ||--o{ demo_slots : "Main Teacher conducts"
    demo_slots ||--o{ demo_bookings : "holds"
    demo_bookings ||--o| demo_evaluations : "evaluated (immutable)"
    teacher_profiles |o--o{ demo_evaluations : "recommended Sub-Teacher"

    skills ||--o{ batches : "taught in"
    teacher_profiles ||--o{ batches : "primary teacher"
    batches ||--o{ batch_substitutes : "preferred (soft removal)"
    batches ||--o{ batch_memberships : "members (history)"
    enrollments ||--o{ batch_memberships : "joins"
    batches ||--o{ batch_schedules : "versioned weekly schedules"
    batch_schedules ||--o{ class_sessions : "generates"
    batches ||--o{ class_sessions : "has"
    class_sessions |o--o{ class_sessions : "rescheduled to"
    class_sessions ||--o{ session_teacher_changes : "actual-teacher history"
    class_sessions ||--o{ session_roster_entries : "explicit make-up roster"
    enrollments ||--o{ session_roster_entries : "attends"

    leads { uuid id PK
        varchar phone "E.164, one live lead per phone"
        enum status "NEW..CONVERTED|CLOSED"
        timestamp last_contact_at
        timestamp next_follow_up_at }
    demo_slots { uuid id PK
        timestamp scheduled_start_at "UTC"
        varchar timezone "IANA"
        int capacity "CHECK one-to-one = 1"
        enum mode
        enum status }
    demo_bookings { uuid id PK
        enum status "BOOKED|ATTENDED|ABSENT|CANCELLED"
        varchar active_key UK "slot:lead while not cancelled" }
    batches { uuid id PK
        date start_date
        date end_date "mandatory, CHECK >= start"
        enum status "UPCOMING|ACTIVE|COMPLETED|INACTIVE" }
    batch_memberships { uuid id PK
        timestamp start_at
        timestamp end_at
        uuid open_enrollment_id UK "= enrollment_id while open" }
    batch_schedules { uuid id PK
        int day_of_week "ISO 1-7"
        varchar start_time "local HH:MM"
        int duration_minutes "CHECK 60|120"
        varchar timezone
        date effective_from
        date effective_until
        uuid replaced_by_id }
    class_sessions { uuid id PK
        uuid batch_schedule_id "NULL for make-up/rescheduled"
        timestamp scheduled_start_at "UTC, UNIQUE with schedule"
        int duration_minutes "CHECK 60|120"
        uuid scheduled_teacher_profile_id
        uuid actual_teacher_profile_id
        enum status
        uuid original_session_id
        varchar meeting_url "released via Join only" }
```

Database-enforced invariants (verified by tests against Postgres):
- **No duplicate live booking:** `UNIQUE(demo_bookings.active_key)` plus a NULL-safe CHECK, so a lead can't hold two live bookings for the same slot.
- **Demo slot shape:** the capacity/mode CHECK (one-to-one ⇒ 1) and the duration CHECK.
- **One open membership:** `UNIQUE(batch_memberships.open_enrollment_id)` plus a NULL-safe CHECK, so each enrollment has at most one open membership.
- **Batch dates:** the end date is mandatory and must be on or after the start date.
- **60/120-minute classes:** duration CHECKs on `batch_schedules` and `class_sessions`; 90 minutes is rejected by the database itself.
- **Idempotent generation:** `UNIQUE(class_sessions.batch_schedule_id, scheduled_start_at)`.

As in Modules 2–3, partial unique indexes were avoided because Prisma would treat them as drift.

### Permission matrix (Modules 4–5)

| Capability | Admin | Main Teacher | Sub-Teacher | Student |
|---|---|---|---|---|
| Leads, follow-ups, lead sources | ✅ | ❌ | ❌ | ❌ |
| Demo slots: create / edit / cancel / complete | ✅ | ❌ | ❌ | ❌ |
| Demo slots: view | All | Own slots only | ❌ | ❌ |
| Book / cancel demo bookings | ✅ | ❌ | ❌ | ❌ (no self-booking) |
| Mark demo attendance | ✅ | Own slots | ❌ | ❌ |
| Submit demo evaluation (once) | ❌ | Own slots only | ❌ | ❌ |
| Convert lead | ✅ | ❌ | ❌ | ❌ |
| Batches: create / edit / status / members / substitutes / schedules | ✅ | ❌ | ❌ | ❌ |
| Batches: view | All | All | Primary or preferred-substitute batches | Own batches (no roster) |
| Sessions: substitute / reschedule / cancel / make-up / meeting link | ✅ | ❌ | ❌ | ❌ |
| Sessions: view | All | All | Batches they lead + sessions they actually teach (substitute: that session only) | Sessions on their roster |
| Session roster | Contact details | Contact details | Names + skill | ❌ |
| Meeting URL | Visible | Visible | Visible for their sessions | Only via Join, in the window |

Session-scoped substitute access is enforced by `sessionPolicy`. Covering a session never extends `studentPolicy`, so a substitute gets no student records, IDs, locations or finances.

### Lead workflow

1. **Create lead:** `POST /leads`. No user is created. Status NEW, recorded in status history.
2. **Follow-ups:** each `POST /leads/:id/interactions` appends a record, updates last contact and the next follow-up, and moves NEW to CONTACTED. "Overdue" and "today" are computed in the school time zone.
3. **Book demo:** `POST /demo-bookings`. The slot row is locked, then capacity, duplicate, skill and lead-status checks run before the booking is inserted with its `active_key`, and the lead moves to DEMO_BOOKED. Concurrency test: 5 simultaneous bookings for a 2-place slot produce exactly 2.
4. **Conduct and evaluate:** after the start time, only the slot's Main Teacher evaluates, once. The booking becomes ATTENDED and the lead DEMO_DONE. A recommended Sub-Teacher is stored, nothing more.
5. **Convert:** one transaction as described in the API reference. Missing teacher or batch are reported as `pendingSteps`, derived live from the enrollment. A recommendation is carried forward as a PENDING Module 3 recommendation.

### Batch and scheduling workflow

1. **Create batch:** batch, first schedule(s) and immediate session generation happen in one transaction.
2. **Add students:** the enrollment row is locked; the enrollment must be active, match the batch skill, and have no open membership. Moving a student closes the old membership and opens a new one atomically.
3. **Generate sessions:** for each active schedule, iterate *local* calendar dates in the schedule's IANA zone within
   `[max(today, effectiveFrom, batch.start), min(today + horizon, effectiveUntil, batch.end)]`.
   For each matching weekday, convert the local date and time to UTC (DST-aware) and `createMany … skipDuplicates`.
4. **Schedule change:** end-date the old version, cancel (and keep) its scheduled sessions from the effective date with a reason, create the new version, generate its sessions. Already conducted, cancelled or rescheduled sessions are never rewritten.
5. **Substitute:** set the session's actual teacher and append a `SessionTeacherChange` row. The scheduled teacher and the batch primary stay unchanged.
6. **Make-up:** a concrete MAKE_UP session with an explicit roster of members. It doesn't touch the schedule.
7. **Reschedule:** a new linked session is created; the original becomes RESCHEDULED with its date and teacher intact.
8. **Cancel:** keeps the reason and actor. Nothing is deleted.

### Roster rule

- **Regular sessions:** the memberships active at the session's start (`startAt ≤ start < endAt`). Past rosters therefore stay historical, and a newly added student appears in future sessions only.
- **Make-up sessions:** the `session_roster_entries` rows.
- Attendance (Module 7) materializes these rosters into `attendance` rows (see below).

### Background job

`jobs/scheduler.ts` runs in-process every `SCHEDULER_INTERVAL_MINUTES` (and once at startup), inside a transaction holding `pg_try_advisory_xact_lock`, so only one API instance runs it at a time. The lock is released automatically, even if the process crashes. Each tick:
1. Advances batch statuses (UPCOMING→ACTIVE on the start date, ACTIVE→COMPLETED after the end date).
2. Extends the session horizon for all running batches.

Both steps are idempotent, so retries are safe and failures are logged.

The job is never the only source of correctness: creating or changing batches and schedules generates sessions synchronously, and every operation re-validates its rules. When Redis/BullMQ arrives, `runSchedulerTick` can become a repeatable job unchanged.

### Time zones

- Instants are stored as UTC `timestamptz`.
- Recurring schedules store a local `HH:MM` plus an IANA zone.
- Batch start/end dates and follow-up "today" use `SCHOOL_TIMEZONE`.
- `zonedTimeToUtc` resolves the offset at the target instant, so a 18:00 New York class is 23:00 UTC in winter and 22:00 UTC in summer (unit-tested).
- The UI renders times in the session's or slot's zone.

## Modules 6–7 — Packages, Payments, Receipts & Attendance

### ER diagram

```mermaid
erDiagram
  Enrollment ||--o{ Package : "has (one open at a time)"
  Package ||--o{ UnitLedgerEntry : "source of truth for units"
  Package ||--o{ PackageExpiryChange : "immutable history"
  Package ||--o{ Payment : ""
  Payment ||--o{ PaymentAdjustment : "signed corrections"
  Payment ||--o| Refund : "full refund, once"
  Payment ||--o{ Receipt : "one ISSUED at a time"
  Receipt |o--o| Receipt : "replaces (after void)"
  ClassSession ||--o{ Attendance : "UNIQUE(session, enrollment)"
  Enrollment ||--o{ Attendance : ""
  Attendance ||--o{ UnitLedgerEntry : "consumption / reversal"
  Attendance ||--o{ AttendanceCorrection : "immutable"
  Package ||--o{ Attendance : "charged package"
```

New tables: `system_settings`, `packages`, `unit_ledger_entries`, `package_expiry_changes`, `payments`, `payment_adjustments`, `refunds`, `receipts`, `receipt_sequences`, `attendance`, `attendance_corrections`; `class_sessions` gains `attendance_finalized_at/_by`. Migration: `20261203090000_packages_payments_attendance`.

### Database guarantees (migration SQL — Prisma ignores these)

- **One open package per enrollment:** `packages.open_enrollment_id` UNIQUE + CHECK `(status IN (PENDING, ACTIVE)) ⇔ open_enrollment_id = enrollment_id`.
- **Ledger sign rules:** GRANT > 0; CONSUMPTION < 0 and linked to an attendance; REVERSAL ≠ 0 and references the reversed entry; ADJUSTMENT ≠ 0.
- **Never negative:** an AFTER INSERT trigger rejects any entry that leaves `SUM(units_delta) < 0` (the service checks first under a row lock; the trigger is the backstop).
- **Idempotency:** `unit_ledger_entries.idempotency_key` UNIQUE — `grant:<pkg>`, `consumption:<attendance>:v<version>`, `reversal:<entry>`, `adjustment:<uuid>`.
- **Append-only:** `llp_forbid_mutation()` rejects UPDATE/DELETE on ledger entries, payments, payment adjustments, refunds, expiry changes and attendance corrections.
- **Receipts:** `llp_receipts_guard()` forbids DELETE and allows only ISSUED → VOIDED (other columns immutable). `active_payment_id` UNIQUE ⇒ one ISSUED receipt per payment.
- **Attendance:** `UNIQUE(class_session_id, enrollment_id)`; finalized rows must have a non-UNMARKED status and a charge; a positive charge needs a charged package.

### Permission matrix (Modules 6–7)

| Capability | Admin | Main Teacher | Sub-Teacher | Student |
|---|---|---|---|---|
| Packages: create / activate / extend / adjust / cancel | ✅ | ❌ | ❌ | ❌ |
| Package entitlement (units, status, expiry) | Full + money | Units & expiry, no money | Assigned students: status, units left, expiry | Own, no money |
| Payments, adjustments, refunds, receipts, outstanding | ✅ | ❌ | ❌ | ❌ |
| Settings (policies, business profile) | ✅ | ❌ | ❌ | ❌ |
| View session attendance | All | All | Sessions they lead or conduct | Own row |
| Mark draft attendance | ✅ | Sessions they conduct | Sessions they conduct | ❌ |
| Finalize / override / correct attendance | ✅ | ❌ | ❌ | ❌ |
| Student attendance history | All | All | Enrollments they teach | Own |

### Package lifecycle

`PENDING` (no units) → **activate** (explicit; reason required unless fully paid; GRANT written in the same transaction) → `ACTIVE` → `COMPLETED` when the balance reaches 0 (same transaction as the consuming entry) or `EXPIRED` after the inclusive expiry date (scheduler, idempotent). `CANCELLED` from PENDING/ACTIVE with a reason. Expiry extensions need a reason and can reopen an EXPIRED package only when no other package is open. Usability is always checked at operation time: `status = ACTIVE ∧ today ≤ expiry ∧ start ≤ sessionDate ≤ expiry` (school-zone dates).

### Finalization algorithm (`POST /class-sessions/:id/attendance/finalize`)

One transaction:
1. `SELECT … FOR UPDATE` on the session; reject if already finalized, not SCHEDULED or not started.
2. Re-materialize the roster (memberships active at the start, or the make-up roster).
3. Lock every candidate package row in sorted id order (no deadlocks between concurrent finalizations), re-read them and their ledger balances.
4. For each record compute the policy outcome (current attendance policy, snapshotted), apply any Admin override, pick the enrollment's open package and verify usability and remaining units (cumulative per package). Collect **all** failures.
5. Any failure → throw `FINALIZATION_FAILED` with every failing record; the transaction rolls back completely.
6. Otherwise write each record's snapshot/charge, append CONSUMPTION entries (`consumption:<att>:v0`), complete exhausted packages, mark the session COMPLETED with `attendance_finalized_at`.

Concurrent finalization of the same session serializes on the session lock (second → 409). Two sessions drawing on the same package serialize on the package lock; the second sees the reduced balance.

### Correction algorithm

Lock the session, then the attendance row, then the involved package(s). Recompute with the policy **snapshotted at finalization**. Previous charge > 0 → REVERSAL on the original package (referencing the last consumption). New charge > 0 → CONSUMPTION on the original package (or, if there was none, the currently eligible package). Package status follows the balance: exhausted → COMPLETED; a COMPLETED package that regains units is reopened only if still within its window and no other package is open (otherwise it stays COMPLETED and the effect is reported). The attendance row gets `version + 1`; an immutable `AttendanceCorrection` keeps the full prior state. Units are never moved to a newer package.

### Background jobs

Each scheduler tick now also: expires ACTIVE packages past their expiry; materializes rosters for sessions starting within 24 h (or already started, up to 14 days back); counts and logs sessions whose attendance is overdue (`ATTENDANCE_OVERDUE_HOURS` after the end). It never finalizes attendance and never deducts units.
