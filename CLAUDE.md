# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

Live-Learning Platform: an operations system for a teaching business (first skill: Bharatanatyam; the model must stay skill-agnostic). It is built **module by module**. Implemented:
- **Module 1:** Foundation & Identity/Access.
- **Module 2:** Students (guardians, emergency contacts, ID documents, skills, enrollments).
- **Module 3:** Teachers (teacher skills, teacher assignments, Main Teacher recommendations).
- **Module 4:** Leads & Demos (lead sources, leads, follow-ups, demo slots, bookings, evaluations, conversion).
- **Module 5:** Batches & Scheduling (batches, memberships, substitutes, versioned schedules, materialized class sessions, make-ups, rescheduling, Join Class, in-process scheduler).
- **Module 6:** Packages, Payments & Receipts (settings, packages, unit ledger, expiry changes, payments, adjustments, full refunds, numbered PDF receipts).
- **Module 7:** Attendance (roster materialization, draft marking, cancellation/no-show policy, atomic finalization, corrections).

Do not implement later modules (recordings, academic notes/progress, Cloudflare Stream, Redis/BullMQ) unless the user explicitly asks. Each module needs the user's approval before work starts. The business/domain baseline for all modules is `live_learning_platform_v1_domain_plan.pdf`. Consult it when designing anything new: it defines lifecycles, invariants, the permission matrix and the "never hard-delete history / snapshot config at event time" rules.

Deeper docs: `docs/ARCHITECTURE.md` (ER diagram, auth flow, permission matrix) and `docs/API.md` (endpoint contracts, error codes).

## Commands

npm workspaces (`server`, `client`). Run from the repo root unless noted.

```bash
npm install                    # .npmrc sets legacy-peer-deps (npm 10 crashes on vitest 4 peers otherwise)
npm run db:up                  # docker compose: Postgres (host port 5433) + Mailpit (SMTP 1025, UI :8025)
npm run db:migrate             # prisma migrate dev against DATABASE_URL
npm run db:seed                # idempotent; admin from SEED_ADMIN_* env + skill catalog; demo users/enrollments if SEED_DEMO_DATA=true
npm run dev                    # API :4000 + Vite :5173 (Vite proxies /api -> API)
npm test                       # server + client tests
npm run typecheck              # tsc for both packages (no ESLint configured)
npm run build

# Single test file / single test
npm test -w server -- tests/auth.test.ts
npm test -w server -- tests/auth.test.ts -t "rejects login for a suspended user"
npm test -w client -- src/routes/guards.test.tsx

# New migration after editing server/prisma/schema.prisma
npm run prisma -w server -- migrate dev --name <change>
```

- `prisma migrate dev` refuses to run non-interactively when Prisma emits a data-loss warning. Instead, generate the SQL with `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script` into a new `prisma/migrations/<timestamp>_<name>/migration.sql`, review it, then apply it with `npm run db:migrate:deploy -w server`. Never edit an applied migration; add a new one (see `20261126130000_fix_assignment_open_check`).
- CHECK constraints live only in migration SQL. Prisma ignores them, so they survive `migrate dev`.
- On Windows, a running dev server locks Prisma's query-engine DLL and `prisma generate` fails with EPERM. Stop `npm run dev` first.

- All config comes from a **single repo-root `.env`**: the server loads it in `server/src/config/env.ts` (zod-validated, exits on invalid config), server npm scripts wrap Prisma with `dotenv -e ../.env`, and Vite uses `envDir: '..'` (only `VITE_*` reaches the browser).
- Server tests are integration tests against a real Postgres database `llp_test` (`TEST_DATABASE_URL`, created by `docker/postgres/init`). `tests/global-setup.ts` runs `prisma migrate deploy` on it, and every test truncates all tables (`tests/setup.ts`). When adding a table, add it to the `TRUNCATE` list in `tests/helpers.ts`. Files run sequentially (`fileParallelism: false`). `vitest.config.ts` refuses to run if the test DB equals the dev DB. The tests force `MAIL_TRANSPORT=memory` and read sent mail via `outbox()`.

## Server architecture (`server/src`)

Express 5 (async handlers throw; no try/catch wrappers needed) + Prisma 6 + zod 4, ESM with `NodeNext` resolution, so **relative imports must use `.js` extensions**.

Modules: `auth`, `users` (+ `identity.service.ts`), `profiles`, `students`, `skills`, `enrollments` (also mounts the assignment/recommendation routes), `assignments` (services only), `teachers` (+ `teacher-eligibility.ts`), `leads` (+ `conversion.service.ts`), `demos`, `batches`, `scheduling` (schedules, session generation, sessions), `settings` (policies, business profile), `packages` (packages, `ledger.service.ts`, `finance.service.ts` for payments/adjustments/refunds, `receipts.service.ts`), `attendance` (+ `attendance.rules.ts`). Background work lives in `jobs/scheduler.ts`. Each module in `modules/<name>/` is split into `*.routes.ts` → `*.controller.ts` (thin: parse req, call service, shape `{ data }`) → `*.service.ts` (business logic, transactions, audit) plus `*.schemas.ts` (zod). The `validate({ body, query, params })` middleware replaces `req.body/query/params` with parsed output (query/params via `defineProperty` because they are getters in Express 5).

**Identity model:** one `User` per human. Role-specific `AdminProfile` / `TeacherProfile` / `StudentProfile` rows extend it. **Roles are never stored on the user**: `deriveRoles()` in `common/rbac/roles.ts` computes them from which profiles exist (`TeacherProfile.isMainTeacher` → `MAIN_TEACHER` vs `SUB_TEACHER`). The `Role` enum is persisted only as a snapshot on `AuditLog.actorRoles`. Phone numbers are normalized to E.164 by `phoneSchema`/`normalizePhone` (default country code from env) before storage or lookup.

**Authorization is three layers. Reuse them in new modules:**
1. Route level: `authenticate()` then `requirePermissions(Permission.X)` (`middlewares/`). Permissions and the role→permission map live in `common/rbac/permissions.ts`. Add new permissions there.
2. Relationship level, in services: `common/rbac/policies.ts` (`userPolicy`, `studentPolicy`, `teacherPolicy`, `enrollmentPolicy`).
   - `studentPolicy.view()` returns a **view** or null: `full` (Admin), `staff` (Main Teacher), `assigned` (Sub-Teacher with an *open* TeacherAssignment), `self`.
   - `listScope()` returns the Prisma `where` for listings.
   - `AuthContext` carries `teacherProfileId` / `studentProfileId` for these checks.
   - Sub-Teachers gain access to a student only through an open assignment and lose it when the assignment ends.
3. Output level: mappers that explicitly whitelist fields. Never return Prisma rows directly.
   - Users: `toUserDto()` in `users/user.mapper.ts`; load with `userWithProfilesInclude`.
   - Students: `toStudentDetail(row, view)` / `toStudentListItem` in `students/student.mapper.ts`. These **omit** sections the view may not see; Sub-Teachers never get email, location, guardians or documents.

**Auth/session mechanics** (`modules/auth/`): the JWT access token carries only `sub` + `sid`. `authenticate()` reloads the `AuthSession` + user **on every request**, so revocation is immediate; that is why status changes and password changes call `revokeAllUserSessions`. The refresh token is the cookie `llp_rt` = `<sessionId>.<secret>` (only sha256 stored, `Path=/api/v1/auth`, SameSite=Strict), rotated on each refresh. There is a 30 s grace window for the previous token (parallel tabs); older tokens count as reuse and revoke the session. Users with `mustChangePassword` (admin-created or admin-reset accounts get a server-generated temp password) are blocked with `PASSWORD_CHANGE_REQUIRED` except on routes using `authenticate({ allowPendingPasswordChange: true })`. Forgot-password must return an identical response for every input; reset emails go only to ACTIVE users with `emailVerifiedAt` set (admin attests verification), and the email send is intentionally not awaited.

**Other conventions:**
- Throw `AppError` (`common/errors.ts`) with a stable `ErrorCode`. The central `error-handler.ts` maps AppError/ZodError/Prisma P2002/P2025 to `{ error: { code, message, details? } }`.
- Mutations that matter are wrapped in `prisma.$transaction` and call `recordAudit(entry, tx)` (`common/audit`) inside the same transaction. Add new action names to `AuditAction`.
- Business invariants that the DB can't express are enforced in services, e.g. a minor (<18) student must keep ≥1 guardian (`assertGuardianRequirement`), and students need ≥1 emergency contact. Guardian/emergency-contact updates use upsert-by-id "replace the set" semantics (`students/student-profile.service.ts`). Removing teacher/student profiles is deliberately unsupported (409); deactivate instead.
- External providers sit behind adapters: `common/mail/mailer.ts` (smtp | console | memory) and `common/storage/file-storage.ts` (local disk under `STORAGE_DIR`).
- **File uploads:**
  - `middlewares/upload.ts` parses multipart uploads with multer, in memory.
  - `storeUpload()` sniffs the real file type from magic bytes and applies per-purpose size and type rules. Call it inside `withFileTransaction()` so stored blobs are deleted if the transaction fails.
  - Serve files only through `sendStoredFile()` from authorized endpoints. Never expose a public URL.
  - Every identity-document download must `recordAudit` an `identity_document.accessed` entry.
- **Creating a role profile for a phone number** goes through `users/identity.service.ts` (`prepareIdentity` → `materializeIdentity`). Never create a second User.
  - Phone already has that profile → `PHONE_ALREADY_EXISTS`.
  - Phone belongs to someone else → `EXISTING_USER_CONFIRMATION_REQUIRED`, until the admin resubmits with `existingUserId`.
  - Account status is identity-wide; the student and teacher status endpoints delegate to `usersService.updateStatus`.
- **Teacher assignments are history:**
  - To change a teacher, close the open row (`endAt`, `endReason`, `openEnrollmentId = null`) and insert a new one. Never change the teacher on an existing row.
  - "At most one open assignment per enrollment" is enforced by `UNIQUE(open_enrollment_id)` plus a NULL-safe CHECK constraint.
  - Assignment changes lock the enrollment row with `SELECT … FOR UPDATE` (see `assignments.service.ts`).
  - Only Admins assign. Main Teachers create `TeacherRecommendation`s, which never change assignments.
- **No hard deletes in Modules 2–3:**
  - Guardians are deactivated (`deactivatedAt`).
  - Teacher skills are removed (`removedAt`); re-adding one reactivates the same row.
  - ID documents are revoked.
  - Enrollments change status with an append-only `EnrollmentStatusChange` history.
  - Only ACTIVE skills accept new enrollments or qualifications.
- Zod 4 gotcha: object-level `superRefine` still runs after a field-level refine fails, and it receives the **un-transformed** value. Guard with `instanceof Date` (or similar) before using transformed fields.
- **Teacher eligibility:** "may this teacher take new work for this skill" is always `assertEligibleTeacher` (`teachers/teacher-eligibility.ts`): account ACTIVE + active TeacherSkill, plus optional `requireMainTeacher` / `requireSubTeacher`. Assignments, demo slots, evaluations, batches, substitutes and sessions all use it.
- **Composable transactions:** reusable steps take a `tx`, e.g. `assignTeacherInTx`, `addMembershipInTx` and `setBatchStatusInTx`. Lead conversion composes them in ONE transaction; follow that pattern instead of nesting `prisma.$transaction`.
- **Open-row pattern** (no partial indexes, because Prisma would drop them as drift): a nullable key column with UNIQUE, plus a NULL-safe CHECK in migration SQL.
  - Teacher assignments and batch memberships use `openEnrollmentId`.
  - Demo bookings use `activeKey` = `slotId:leadId` while not cancelled.
  - When closing a row, always null the key.
- **Status machines** live in code maps (`MANUAL_TRANSITIONS` in `leads/lead.rules.ts`, `BATCH_TRANSITIONS` in `batches.service.ts`) and are mirrored in `client/src/types/operations.ts` for UX only.
  - Lead DEMO_BOOKED, DEMO_DONE and CONVERTED are reached only through booking, evaluation and conversion.
  - Demo evaluations are immutable, one per booking.
- **Sessions:** times are stored as UTC; schedules keep local `HH:MM` plus an IANA zone. Use `utils/time.ts` (`zonedTimeToUtc` is DST-aware) and never treat a local schedule as a fixed UTC time.
  - Generation (`scheduling/session-generation.service.ts`) is idempotent via `UNIQUE(batch_schedule_id, scheduled_start_at)` + `skipDuplicates`, and is also run synchronously on batch or schedule changes.
  - Schedule edits create a new version and cancel (never delete or move) the old version's future sessions.
  - Reschedule = new linked session + original RESCHEDULED.
  - Substitutes change `actualTeacherProfileId` only, plus a `SessionTeacherChange` row.
- **Session rosters:** regular sessions use the memberships active at the session start (`membershipActiveAt`); make-ups use `session_roster_entries`.
- **Session access:** `sessionPolicy` levels are full, teacher (batch primary), substitute (session-scoped: roster names only) and student. Meeting URLs reach students only via `POST /class-sessions/:id/join`, inside the join window.
- **Scheduler:** `jobs/scheduler.ts` takes a transaction-scoped advisory lock (`pg_try_advisory_xact_lock`; a session-level lock is unsafe with a connection pool). It is started from `server.ts` only, never in tests.
- Prisma gotcha: `{ id: undefined }` inside a where/`OR` matches every row. Build optional clauses conditionally.
- Rate limiters (`middlewares/rate-limit.ts`) use the in-memory store and are created per `createApp()`.
- **Units and money (Modules 6–7):**
  - The unit ledger is the only source of truth: remaining = `SUM(units_delta)`. Write it only via `appendEntry` (in `ledger.service.ts`) while holding the package lock (`lockPackages`, sorted ids), with a unique `idempotencyKey`. Never UPDATE/DELETE ledger, payments, adjustments, refunds, expiry changes or corrections (DB triggers reject it).
  - Money is `Prisma.Decimal` (`utils/money.ts`); APIs return strings via `money()`. Financial state (UNPAID/PARTIALLY_PAID/PAID/OVERPAID) is derived in `financialSummaries`, never stored.
  - Package dates are school-zone calendar dates with an inclusive window (`expiryFor`). Check usability with `unusableReason` at operation time; never rely on the expiry job.
  - Settings are read at event time and snapshotted (package `policySnapshot`, attendance `policySnapshot`); corrections reuse the attendance snapshot.
  - Finalization/corrections lock order: session → attendance row → packages (sorted). Finalization collects every failing record and throws `FINALIZATION_FAILED` so nothing is written. Corrections reverse on the original package and never move units to a newer one.
  - Module 5 hooks: `cancelSession` finalizes all rows as TEACHER_CANCELLED (0 units); reschedule and `cancelSessionsFrom` delete only unfinalized drafts.
  - Receipt numbers come from the `receipt_sequences` UPSERT … RETURNING; receipts render from their stored snapshot.

## Client architecture (`client/src`)

React 19 + React Router 7 (`createBrowserRouter` in `routes/router.tsx`) + TanStack Query + react-hook-form/zod. `@/` aliases `src/`.

- `services/api.ts`: the axios instance. The access token is kept **in memory only** (never localStorage). On a 401 the interceptor does one single-flight `refreshSession()` and retries, else calls the session-expired handler registered by `AuthContext`.
- `contexts/AuthContext.tsx` restores the session on load via `POST /auth/refresh` (cookie) and exposes `status`/`user`/`login`/`logout`/`reloadUser`.
- `routes/guards.tsx`: `RequireAuth` (also redirects `mustChangePassword` users to `/change-password`), `RequireRole`, `GuestOnly`. These guards are UX only; the API enforces everything independently.
- Landing route per user comes from `primaryRole` (server-computed precedence ADMIN > MAIN_TEACHER > SUB_TEACHER > STUDENT) via `homePathFor()` in `utils/roles.ts`.
- Client zod schemas in `validations/` mirror server rules for UX (password policy, minor→guardian), but the server stays authoritative.
- Dashboards show real counts and assignments where the API exists, and explicit placeholders ("—, available in a later module") for data owned by unbuilt modules (batches, classes). Do not fabricate statistics. Sidebar "coming soon" items are disabled list entries, never links.
- `utils/permissions.ts` mirrors the server's role→permission map so the UI can hide actions (`can(user, 'students:manage')`). Keep it in sync with `server/src/common/rbac/permissions.ts`.
- The student detail page builds its tabs from the sections the server returned.
- Private photos and documents are fetched as blobs with the bearer token (`components/Avatar.tsx`, document download), because `<img src>` cannot send the Authorization header.
- Shared building blocks:
  - `components/ui/`: DataTable, Pagination, SearchInput/FilterSelect, SelectField, TextAreaField, Tabs, Modal, and ConfirmDialog (use it for every deactivate, reassign or revoke action).
  - `components/SkillPicker.tsx`: skills come from the API, never hardcoded.
  - `components/ExistingUserPrompt.tsx`: handles `EXISTING_USER_CONFIRMATION_REQUIRED`.
  - Module 2–3 API calls are in `services/academy.service.ts`; their types are in `types/academy.ts`. Module 6–7 calls are in `services/finance.service.ts` with types in `types/finance.ts`; shared finance UI (badges, `formatMoney`, package/payment modals, `ReceiptPdfButton`) is in `pages/packages/financeUi.tsx`.
- UI primitives are in `components/ui/`. The Tailwind 4 theme (brand colors) is defined via `@theme` in `index.css` (there is no tailwind.config).
