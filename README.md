# Live-Learning Platform

Operations platform for running online and offline teaching: identity, students, teachers, leads and demos, batches and class scheduling, packages, payments, receipts and attendance, and (in later modules) recordings. The first teaching domain is **Bharatanatyam**; the model is skill-agnostic so Guitar, Singing and other skills can follow.

**Current state: Modules 1–7.**

- **Module 1 — Foundation & Identity:** phone + password authentication, sessions, RBAC, admin user accounts, role profiles (Admin / Main Teacher / Sub-Teacher / Student), password reset.
- **Module 2 — Student Management:** student profiles with address, emergency contacts, guardians (required under 18, soft-deactivated), private identity documents with audited access, profile photos, the skill catalog, and multi-skill enrollments with history.
- **Module 3 — Teacher Management:** teacher profiles (Main / Sub), teaching skills, history-preserving teacher assignments per enrollment (one open assignment enforced by the database), and Main Teacher recommendations.
- **Module 4 — Lead & Demo Management:** enquiries with configurable sources and a validated lifecycle, append-only follow-up history with overdue/today tracking, demo slots (Main Teacher, capacity, time zone), concurrency-safe demo bookings, immutable demo evaluations, and transactional lead → student conversion.
- **Module 5 — Batch & Scheduling:** batches with mandatory end dates, one-open-membership-per-enrollment history, preferred substitutes, versioned weekly schedules (60/120 min), DST-aware materialized class sessions with a background generator, per-session substitutes, explicit-roster make-ups, rescheduling, cancellation and authorized Join Class.
- **Module 6 — Packages, Payments & Receipts:** per-enrollment unit packages (default 8 units / 28 days, configurable and snapshotted), explicit activation, an append-only unit ledger as the source of truth, expiry extensions with immutable history, immutable manual payments with signed adjustments, derived financial state, full refunds, and numbered PDF receipts with void + reissue.
- **Module 7 — Attendance:** idempotent roster materialization, teacher draft marking, configurable cancellation / no-show policy, atomic all-or-nothing Admin finalization that consumes ledger units, Admin corrections with reversal + replacement entries, attendance dashboard and student history.

- Architecture, ER diagram, auth flow and permission matrix: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- API reference: [`docs/API.md`](docs/API.md)
- Domain baseline: [`live_learning_platform_v1_domain_plan.pdf`](live_learning_platform_v1_domain_plan.pdf)

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 7, TypeScript, Tailwind CSS 4, React Router 7, TanStack Query 5, React Hook Form, Zod 4, Axios |
| Backend | Node.js, Express 5, TypeScript (strict), Zod 4, Prisma 6, pino |
| Database | PostgreSQL 16 |
| Security | Argon2id, JWT access tokens + rotating HttpOnly refresh cookies, RBAC middleware, express-rate-limit, helmet |
| Tooling | Docker Compose (Postgres + Mailpit), Vitest, Supertest, Testing Library |

## Prerequisites

- Node.js **20.19+** (tested on 22.13) and npm 10
- Docker Desktop (for PostgreSQL and the Mailpit email catcher)

## Setup

```bash
# 1. Install dependencies (npm workspaces: server + client)
npm install

# 2. Create your environment file and fill in the placeholders
cp .env.example .env
```

Edit `.env`:

| Variable | What to set |
|---|---|
| `POSTGRES_PASSWORD` + the password inside `DATABASE_URL` / `TEST_DATABASE_URL` | Any local password (keep all three in sync) |
| `POSTGRES_PORT` | Defaults to `5433` to avoid clashing with other local Postgres instances |
| `JWT_ACCESS_SECRET` | ≥32 random chars: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_EMAIL` | The first admin account (password must meet the policy: 10+ chars, upper, lower, digit) |
| `SEED_DEMO_DATA` / `SEED_DEMO_PASSWORD` | `true` + a policy-compliant password to create sample teacher/student users |
| `MAIL_TRANSPORT` | `smtp` (Mailpit locally), `console` (log emails) |
| `STORAGE_DIR` | Where private uploads (ID documents, photos) are stored; default `server/storage/` (gitignored) |
| `SCHOOL_TIMEZONE` | IANA zone for school dates and follow-ups (default `Asia/Kolkata`) |
| `SESSION_GENERATION_HORIZON_DAYS` / `SCHEDULER_INTERVAL_MINUTES` | How far ahead class sessions are materialized (30) and how often the in-process scheduler runs (60; `0` disables it) |
| `JOIN_WINDOW_MINUTES` | How long before a class “Join class” opens (15) |

Everything else has sensible defaults; see the comments in `.env.example`.

## Database

```bash
npm run db:up                  # start PostgreSQL + Mailpit (docker compose up -d)
npm run db:migrate             # apply Prisma migrations (prisma migrate dev)
npm run db:seed                # initial admin + skill catalog (+ demo users/enrollments if enabled); safe to re-run
```

More Prisma commands (run from the repo root):

```bash
npm run db:migrate:deploy -w server   # apply migrations without generating new ones (CI/production)
npm run db:reset -w server            # drop and re-migrate the dev database (then run npm run db:seed)
npm run db:studio -w server           # browse data in Prisma Studio
npm run prisma -w server -- migrate dev --name <change>   # create a new migration after editing schema.prisma
```

The test database `llp_test` is created automatically the first time the Postgres container starts (`docker/postgres/init`). If you created the volume before that script existed, run `docker compose down -v && npm run db:up`.

## Running locally

```bash
npm run dev            # API on http://localhost:4000, web app on http://localhost:5173
```

Or run them separately:

```bash
npm run dev -w server  # backend only
npm run dev -w client  # frontend only (proxies /api to VITE_API_PROXY_TARGET)
```

Open http://localhost:5173 and sign in with `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD`. Password-reset emails appear in Mailpit at http://localhost:8025.

Demo accounts (when `SEED_DEMO_DATA=true`, password `SEED_DEMO_PASSWORD`): `9000000001` Main Teacher (Bharatanatyam, Singing) · `9000000002` Sub-Teacher (Bharatanatyam) · `9000000003` adult student (Bharatanatyam + Singing) · `9000000004` minor student with a guardian, assigned to the Sub-Teacher.

Sign in as the Sub-Teacher to see that they only have access to their assigned student. Seeding also creates the lead sources (Website, Instagram, …).

### Manual test workflows

**Lead:** Leads → New enquiry → open it → Record interaction (status becomes Contacted) → Demo Management → New demo slot (a Main Teacher qualified for the skill) → back on the lead: Book demo → when the demo time has passed, sign in as that Main Teacher → Demo Management → open the slot → Evaluate (optionally recommend a Sub-Teacher) → as Admin, open the lead → Convert to student (optionally pick teacher and batch; otherwise they show as pending steps).

**Batch:** Batches → New batch (skill, qualified primary teacher, dates, weekly day/time/duration) → open it: Students → Add student (needs an active enrollment in the skill); Teachers → add a preferred substitute; Schedule → change or add a weekly slot; Class sessions → open a session → Assign substitute / Reschedule / Cancel / Meeting link, or create a Make-up session with selected students. Students see their classes on their dashboard and Class Sessions, and “Join class” opens 15 minutes before the start.

**Package & payment:** Packages → New package (search a student, pick the enrollment, amount due) → it is Pending with no units → Activate (a reason is required while unpaid) → the Unit ledger tab shows `GRANT +8` → Record payment (partial) → the Payment status card shows Partially paid and the outstanding amount → record the rest → Paid. Each payment issues a receipt (`REC-YYYYMMDD-NNN`); open it from the package Payments tab or Receipts → PDF. Void a receipt with a reason, then “Issue corrected receipt”.

**Attendance:** open a started class session → Attendance → as its teacher mark each student (Attended / No show / Student cancelled / Teacher cancelled) or “Mark unmarked as attended” → Save draft (no units move) → as Admin: Review & finalize → check the per-student charges (override with a reason if needed) → Finalize attendance → the package ledger shows the CONSUMPTION entries. Cancelling a session records everyone as teacher-cancelled with 0 units. To correct, open the finalized session as Admin → Correct on a row → Preview → Apply: the ledger gains a REVERSAL on the original package (and a new CONSUMPTION if still charged); the original entries stay. Settings holds the package policy, cancellation / no-show policy and receipt business profile (every change needs a reason).

Production build: `npm run build`, then `npm start -w server` and serve `client/dist` behind the same origin as `/api`.

## Testing

```bash
npm test                 # server + client suites
npm test -w server       # API integration tests (needs Postgres running; uses llp_test, migrated automatically)
npm test -w client       # route-guard, permission-mirror and finance-helper tests
npm run typecheck        # strict TypeScript checks for both packages
```

The server suite truncates `llp_test` between tests and refuses to run if `TEST_DATABASE_URL` equals `DATABASE_URL`.

## Notes

- There is no public registration. Admins create every account; the server generates a one-time temporary password that must be changed at first sign-in.
- `.npmrc` sets `legacy-peer-deps=true` to work around an npm 10 peer-resolution crash with Vitest 4 in workspaces.
