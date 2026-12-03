# API Reference — Modules 1–7 (Identity, Students, Teachers, Leads & Demos, Batches & Scheduling, Packages & Payments, Attendance)

Base URL: `/api/v1` · JSON in/out · Times are ISO-8601 UTC · Phone numbers are normalized to E.164 (`98765 43210` → `+919876543210`).

**Success envelope:** `{ "data": ... }` (lists add `"meta": { page, pageSize, total, totalPages }`)
**Error envelope:** `{ "error": { "code": "FORBIDDEN", "message": "...", "details": [{ "path", "message" }]? } }`

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Body/query/params failed validation (`details` lists fields) |
| `INVALID_CREDENTIALS` | 401 / 400 | Wrong phone/password (login) or wrong current password (change) |
| `UNAUTHENTICATED` | 401 | Missing/invalid/expired token, or session revoked |
| `ACCOUNT_SUSPENDED` / `ACCOUNT_INACTIVE` | 403 | Correct password but account not active |
| `PASSWORD_CHANGE_REQUIRED` | 403 | User holds a temporary password; only `/auth/me` and `/auth/change-password` are allowed |
| `FORBIDDEN` | 403 | Authenticated but not permitted |
| `NOT_FOUND` | 404 | Resource does not exist |
| `PHONE_ALREADY_EXISTS` / `CONFLICT` | 409 | Unique constraint / unsupported state change |
| `INVALID_RESET_TOKEN` | 400 | Reset token unknown, used or expired |
| `RATE_LIMITED` | 429 | Too many attempts |
| `EXISTING_USER_CONFIRMATION_REQUIRED` | 409 | Phone belongs to an existing person with another role; `details` = `{ userId, fullName, roles, status }`. Resubmit with `existingUserId` to link |
| `DUPLICATE_ENROLLMENT` / `DUPLICATE_TEACHER_SKILL` | 409 | Unique (student, skill) / (teacher, skill) already exists |
| `SKILL_ALREADY_EXISTS` / `SKILL_INACTIVE` | 409 | Case-insensitive duplicate name / skill closed for new enrollments or qualifications |
| `TEACHER_NOT_QUALIFIED` / `TEACHER_INACTIVE` / `ENROLLMENT_INACTIVE` | 409 | Assignment preconditions failed |
| `ALREADY_ASSIGNED` / `ASSIGNMENT_ALREADY_ENDED` | 409 | Same teacher already current / assignment already closed |
| `TEACHER_HAS_OPEN_ASSIGNMENTS` | 409 | Cannot remove a skill the teacher is still teaching |
| `GUARDIAN_REQUIRED` | 400 | Change would leave a minor without an active guardian |
| `INVALID_FILE` | 400 | Missing, too large, or disallowed file type (checked by content, not name) |
| `INVALID_STATUS_TRANSITION` | 409 | Lead / slot / booking / batch lifecycle violation (`details.allowed` lists valid targets) |
| `LEAD_ALREADY_EXISTS` / `LEAD_NOT_CONVERTIBLE` | 409 | Live lead for this phone exists / lead not DEMO_DONE or already converted |
| `TEACHER_NOT_MAIN` / `SCHEDULE_CONFLICT` | 409 | Demo needs a Main Teacher / overlapping demo or schedule |
| `SLOT_NOT_BOOKABLE` / `SLOT_FULL` / `DUPLICATE_BOOKING` | 409 | Demo booking rules |
| `EVALUATION_EXISTS` / `EVALUATION_NOT_ALLOWED` | 409 | Evaluation is once-only and only after the demo |
| `BATCH_NOT_ACCEPTING` / `SKILL_MISMATCH` / `ALREADY_IN_BATCH` | 409 | Membership rules |
| `OUTSIDE_BATCH_RANGE` / `SESSION_NOT_SCHEDULED` | 400 / 409 | Session outside batch dates / session no longer scheduled |
| `JOIN_NOT_AVAILABLE` | 409 | No link, not scheduled, or outside the join window |

## Authentication

Authenticated endpoints need `Authorization: Bearer <accessToken>`. The refresh token is an HttpOnly cookie `llp_rt` (`Path=/api/v1/auth`, `SameSite=Strict`, `Secure` in production) and is never visible to JavaScript.

| Method & path | Auth | Body | Response |
|---|---|---|---|
| `POST /auth/login` | — (rate-limited: 5 failures / 15 min per IP+phone) | `{ phone, password, rememberMe? }` | `200 { accessToken, expiresIn, user }` + sets cookie |
| `POST /auth/refresh` | refresh cookie | — | `200 { accessToken, expiresIn, user }` + rotated cookie |
| `POST /auth/logout` | refresh cookie | — | `204`, session revoked, cookie cleared |
| `GET /auth/me` | Bearer (temp password allowed) | — | `200 { user }` |
| `POST /auth/change-password` | Bearer (temp password allowed) | `{ currentPassword, newPassword }` | `200 { message, otherSessionsRevoked }` |
| `POST /auth/forgot-password` | — (5 / hour per IP+phone) | `{ phone }` | `202 { message }` — identical for every input |
| `POST /auth/reset-password` | — | `{ token, newPassword }` | `200 { message }`, all sessions revoked |

Password policy: 10–128 characters, upper + lower case letter, a digit, must not contain the account's phone number.

## Users (administration)

| Method & path | Who | Notes |
|---|---|---|
| `GET /users?search=&role=&status=&page=&pageSize=` | ADMIN (all), MAIN_TEACHER (students & teachers, never admins) | Paginated, newest first |
| `GET /users/:id` | Self, ADMIN, MAIN_TEACHER (students & teachers) | 403 otherwise |
| `POST /users` | ADMIN | Returns `{ user, temporaryPassword }` — shown once; user must change it at first login |
| `PATCH /users/:id` | ADMIN | Partial update; `roles` additionally requires `users:assign-roles` |
| `PATCH /users/:id/status` | ADMIN (not self) | `{ status, reason }` — non-ACTIVE revokes all sessions |
| `POST /users/:id/reset-password` | ADMIN (not self) | Returns `{ temporaryPassword }`, revokes sessions |

### `POST /users` body

```json
{
  "fullName": "Meera Nair",
  "phone": "9876543210",
  "email": "parent@example.com",
  "emailVerified": true,
  "roles": ["STUDENT"],
  "teacherProfile": { "qualification": "..." },
  "studentProfile": {
    "dateOfBirth": "2014-06-15",
    "guardians": [
      { "name": "Suresh Nair", "relationship": "FATHER", "phone": "9876500000",
        "email": null, "consent": { "consentGiven": true, "method": "IN_PERSON" } }
    ],
    "emergencyContacts": [{ "name": "Kavya Nair", "relationship": "Aunt", "phone": "9876511111" }]
  }
}
```

Rules: `roles` ⊆ `ADMIN | MAIN_TEACHER | SUB_TEACHER | STUDENT`, at least one, not both teacher roles. `STUDENT` requires `studentProfile` with ≥1 emergency contact; under-18 students require ≥1 guardian. `relationship` ∈ `MOTHER | FATHER | LEGAL_GUARDIAN | GRANDPARENT | SIBLING | OTHER`. `emailVerified` is the admin's attestation and enables email-based reset. Guardian consent is stored with `recordedByUserId` taken from the session.

### `PATCH /users/:id` body (all optional)

`fullName, phone, email, emailVerified, roles, teacherProfile.qualification, studentProfile.{dateOfBirth, guardians, emergencyContacts}`.
Guardian/emergency-contact lists **replace** the stored set: items with `id` are updated, items without are created, omitted ones are removed. Adding the `STUDENT` role needs `dateOfBirth` + `emergencyContacts`. Removing a teacher/student profile returns 409 (deactivate instead). An admin cannot remove their own `ADMIN` role.

## Profiles (self-service)

| Method & path | Who | Body |
|---|---|---|
| `GET /profiles/me` | Any signed-in user | — |
| `PATCH /profiles/me` | Any signed-in user | `{ fullName?, email?, qualification? }` — `qualification` only for teachers; changing email clears verification; any other field → 400 |

## User object

```json
{
  "id": "uuid", "fullName": "…", "phone": "+91…", "email": "…|null", "emailVerified": false,
  "status": "ACTIVE|INACTIVE|SUSPENDED", "roles": ["SUB_TEACHER","STUDENT"], "primaryRole": "SUB_TEACHER",
  "mustChangePassword": false, "createdAt": "…", "updatedAt": "…", "lastLoginAt": "…|null",
  "hasProfilePhoto": false,
  "adminProfile": { "id", "createdAt" } | null,
  "teacherProfile": { "id", "isMainTeacher", "qualification", "createdAt" } | null,
  "studentProfile": { "id", "dateOfBirth": "YYYY-MM-DD", "isMinor",
                      "location": { "area", "city", "state", "pinCode" },
                      "guardians": [...active only], "emergencyContacts": [...], "createdAt" } | null
}
```

`PATCH /profiles/me` also accepts `area, city, state, pinCode` for students (6-digit PIN).

Password hashes, session data and tokens are never serialized (the mapper whitelists fields).

## Health

`GET /health` → `200 { data: { status: "ok" } }` (checks the database connection).

---

# Module 2 — Students, skills and enrollments

Student ids are **StudentProfile ids** (`/students/:id`); the UI shows a short reference `STU-XXXXXXXX`.
Field-level projection: the same endpoint returns different sections depending on the viewer (`view` in the payload):

| View | Who | Receives |
|---|---|---|
| `full` | Admin | everything incl. `documents` (also revoked) and `account` |
| `staff` | Main Teacher | everything except `account`; non-revoked `documents` |
| `assigned` | Sub-Teacher with an **open** assignment | name, phone, DOB, photo, emergency contacts, only the enrollments they teach |
| `self` | The student | own data incl. location and guardians; no `documents`, no `account` |

Hidden sections are **omitted**, not nulled.

## Students

| Method & path | Who | Notes |
|---|---|---|
| `GET /students?search=&status=&skillId=&page=&pageSize=` | Admin, Main Teacher, Sub-Teacher (assigned only) | `skillId` filters by *active* enrollment. Sub-Teacher rows omit `email`/`city` |
| `POST /students` | Admin | Creates identity + profile + emergency contacts + guardians + enrollments in **one transaction**; returns `{ student, temporaryPassword \| null, linkedExistingUser }` |
| `GET /students/:id` | per view above | 403 when no relationship |
| `PATCH /students/:id` | Admin | `fullName, phone, email, emailVerified, dateOfBirth, area, city, state, pinCode` (re-checks minor ⇒ guardian) |
| `PATCH /students/:id/status` | Admin | `{ status, reason }` — account-wide; non-ACTIVE revokes sessions |
| `GET /students/:id/photo` · `PUT /students/:id/photo` (multipart `file`) | viewers · Admin | JPEG/PNG/WebP ≤ 2 MB; private, `Cache-Control: no-store` |

`POST /students` body:

```json
{
  "fullName": "Rahul Verma", "phone": "9876543210", "email": null, "emailVerified": false,
  "dateOfBirth": "2012-05-01", "area": null, "city": "Pune", "state": "Maharashtra", "pinCode": "411001",
  "emergencyContacts": [{ "name": "Sunita Verma", "relationship": "Mother", "phone": "9876500000" }],
  "guardians": [{ "name": "Sunita Verma", "relationship": "MOTHER", "phone": "9876500000",
                  "consent": { "consentGiven": true, "method": "IN_PERSON" } }],
  "skillIds": ["<bharatanatyam-uuid>", "<singing-uuid>"],
  "existingUserId": "<only after EXISTING_USER_CONFIRMATION_REQUIRED>"
}
```

Rules: at least 1 emergency contact (max 3); under 18 ⇒ at least 1 guardian; every skill must be ACTIVE (otherwise the whole request rolls back); a phone already used by a *student* ⇒ `PHONE_ALREADY_EXISTS`; used by someone else ⇒ `EXISTING_USER_CONFIRMATION_REQUIRED`.

## Emergency contacts and guardians

| Method & path | Who | Notes |
|---|---|---|
| `GET /students/:id/emergency-contact` | all views | Returns the list (1–3 contacts) |
| `PUT /students/:id/emergency-contact` | Admin | `{ emergencyContacts: [...] }` replaces the set (items with `id` are updated) |
| `GET /students/:id/guardians?includeInactive=` | Admin, Main Teacher, self | `includeInactive` honoured for Admin only |
| `POST /students/:id/guardians` | Admin | guardian body as above |
| `PATCH /students/:id/guardians/:guardianId` | Admin | partial; consent re-recorded with the admin as `recordedByUserId` |
| `DELETE /students/:id/guardians/:guardianId` | Admin | `{ reason? }` — **deactivates** (record + consent kept); refused with `GUARDIAN_REQUIRED` for a minor's last guardian |

## Identity documents

| Method & path | Who | Notes |
|---|---|---|
| `GET /students/:id/documents` | Admin, Main Teacher | metadata only |
| `POST /students/:id/documents` (multipart: `file`, `documentType`) | Admin | PDF/JPEG/PNG ≤ 5 MB, type sniffed from bytes. `documentType`: `AADHAAR, PAN, PASSPORT, DRIVING_LICENSE, VOTER_ID, OTHER` |
| `GET /students/:id/documents/:documentId/file` | Admin, Main Teacher | streams as attachment; **each access is audit-logged** (`identity_document.accessed`) |
| `POST /students/:id/documents/:documentId/revoke` | Admin | `{ reason }` — retained, no longer downloadable, hidden from Main Teachers |

## Skills

| Method & path | Who | Notes |
|---|---|---|
| `GET /skills?status=&search=` | any signed-in user | includes `activeEnrollments`, `qualifiedTeachers` counts |
| `POST /skills` | Admin | `{ name, description? }` — name unique case-insensitively |
| `PATCH /skills/:id` | Admin | rename / describe |
| `PATCH /skills/:id/status` | Admin | `{ status, reason? }` — inactive skills accept no new enrollments/qualifications; existing records untouched |

## Enrollments

| Method & path | Who | Notes |
|---|---|---|
| `GET /students/:id/enrollments` | per view (Sub-Teacher: only the enrollments they teach) | each item includes `currentTeacher` |
| `POST /students/:id/enrollments` | Admin | `{ skillId, enrolledAt? }` — unique per (student, skill); inactive duplicates must be reactivated |
| `GET /enrollments/:id` | per view | Admin/Main Teacher also get `statusHistory` |
| `PATCH /enrollments/:id` | Admin | `{ enrolledAt }` correction |
| `PATCH /enrollments/:id/status` | Admin | `{ status, reason }` — appends history; **deactivation closes the open teacher assignment in the same transaction**; reactivation requires an active skill |

# Module 3 — Teachers and assignments

## Teachers

| Method & path | Who | Notes |
|---|---|---|
| `GET /teachers?search=&skillId=&teacherType=&status=&page=&pageSize=` | Admin, Main Teacher | `teacherType`: `MAIN_TEACHER` / `SUB_TEACHER`; rows include `currentAssignments` |
| `POST /teachers` | Admin | `{ fullName, phone, email?, emailVerified?, teacherType, qualification?, skillIds (at least 1), existingUserId? }` — identity + TeacherProfile + TeacherSkills in one transaction |
| `GET /teachers/:id` | Admin, Main Teacher, the teacher themself | Admin also gets qualification history and `account` |
| `PATCH /teachers/:id` | Admin | identity fields, `teacherType`, `qualification` |
| `PATCH /teachers/:id/status` | Admin | `{ status, reason }`; existing assignments stay on record, inactive teachers get no new ones |
| `GET /teachers/:id/photo` · `PUT /teachers/:id/photo` | viewers · Admin | as for students |
| `GET /teachers/:id/skills` | viewers | Admin sees removed qualifications too |
| `POST /teachers/:id/skills` | Admin | `{ skillId }` — active skill only; re-adding a removed skill reactivates the original row |
| `DELETE /teachers/:id/skills/:skillId` | Admin | soft removal (`removedAt`); refused while the teacher has open assignments in that skill, or if it is their last skill |
| `GET /teachers/:id/assignments?status=current\|ended\|all&page=` | Admin, Main Teacher, the teacher themself | the teacher's students (with skill + student summary) |

## Teacher assignments

| Method & path | Who | Notes |
|---|---|---|
| `GET /enrollments/:id/teacher-assignments` | per enrollment view | full history, newest first; `isCurrent` flags the open one |
| `GET /enrollments/:id/teacher-assignments/current` | per enrollment view | `null` when unassigned |
| `POST /enrollments/:id/teacher-assignments` | **Admin only** | `{ teacherProfileId, reason?, recommendationId? }` — assigns or reassigns (previous assignment closed with `endReason`) |
| `POST /enrollments/:id/teacher-assignments/:assignmentId/end` | Admin | `{ reason? }` |

## Recommendations (Main Teacher)

| Method & path | Who | Notes |
|---|---|---|
| `GET /enrollments/:id/recommendations` | Admin, Main Teacher | |
| `POST /enrollments/:id/recommendations` | Main Teacher | `{ teacherProfileId, reason? }` — teacher must be active and qualified; **does not change the assignment** |
| `POST /enrollments/:id/recommendations/:recommendationId/dismiss` | Admin | `{ note? }` |

Accepting means the Admin calls `POST /teacher-assignments` with `recommendationId`; the recommendation becomes `ACCEPTED` atomically with the assignment.

---

# Module 4 — Leads & demos

Leads are **Admin-only**. A lead never creates a User until it is converted.

## Lead sources

| Method & path | Notes |
|---|---|
| `GET /lead-sources` | active sources (seeded: Website, Instagram, Facebook, WhatsApp, Referral, Phone Call, Walk-in, Other) |
| `POST /lead-sources` · `PATCH /lead-sources/:id` | `{ name, sortOrder? }` / `{ name?, status?, sortOrder? }` |

## Leads

| Method & path | Notes |
|---|---|
| `GET /leads?search=&status=&skillId=&sourceId=&followUp=overdue\|today\|upcoming\|none&followUpFrom=&followUpTo=&createdFrom=&createdTo=&sort=createdAt\|nextFollowUpAt&order=&page=&pageSize=` | each row has `followUpState` (overdue/today/upcoming, school time zone) |
| `GET /leads/summary` | `{ total, byStatus, followUpsDueToday, overdueFollowUps }` |
| `POST /leads` | `{ fullName, phone, email?, interestedSkillId, sourceId, notes?, nextFollowUpAt? }` — active skill/source; one live (non-converted) lead per phone (`LEAD_ALREADY_EXISTS` with `details.leadId`) |
| `GET /leads/:id` | detail incl. status history, demo bookings + evaluation summaries, conversion (with derived `pendingSteps`) and `existingIdentity` (person with the same phone) |
| `PATCH /leads/:id` | partial; phone/skill locked after conversion |
| `PATCH /leads/:id/status` | `{ status, reason? }` (reason required for CLOSED). Manual transitions: NEW→CONTACTED/CLOSED, CONTACTED→CLOSED, DEMO_BOOKED/DEMO_DONE→CONTACTED/CLOSED, CLOSED→CONTACTED. DEMO_BOOKED, DEMO_DONE and CONVERTED are set only by their workflows. `INVALID_STATUS_TRANSITION` otherwise, or while a demo is booked |
| `GET /leads/:id/interactions` | newest first |
| `POST /leads/:id/interactions` | `{ interactionType: PHONE_CALL\|WHATSAPP\|EMAIL\|IN_PERSON\|OTHER, notes, interactionDate?, nextFollowUpAt? }` — append-only; updates last contact; sets (or clears, when omitted) the next follow-up; NEW→CONTACTED |
| `POST /leads/:id/convert` | see below |

### Conversion — `POST /leads/:id/convert`

```json
{
  "existingUserId": "<after EXISTING_USER_CONFIRMATION_REQUIRED>",
  "studentProfile": { "dateOfBirth": "2010-05-01", "city": "Pune",
                      "emergencyContacts": [{ "name": "…", "relationship": "Mother", "phone": "…" }],
                      "guardians": [] },
  "teacherProfileId": "<optional>", "assignmentReason": "…",
  "batchId": "<optional>", "membershipReason": "…"
}
```

Requires status `DEMO_DONE` and an evaluated, attended demo. In one transaction it creates or reuses (after confirmation) the User and StudentProfile, creates, reactivates or reuses the Enrollment for the interested skill, optionally assigns the teacher (Module 3 rules) and adds the batch membership (Module 5 rules), then marks the lead CONVERTED and links it to the student and enrollment. If any step fails, nothing is written. `studentProfile` is required only when a new profile is created. Response: `{ studentProfileId, enrollmentId, identity, enrollmentOutcome, temporaryPassword | null, pendingSteps: ['TEACHER_ASSIGNMENT' | 'BATCH_MEMBERSHIP'] }`. When no teacher is given and the evaluation recommended one, a PENDING TeacherRecommendation is created (never an assignment).

## Demo slots

Admin manages them; Main Teachers read only the slots they conduct.

| Method & path | Notes |
|---|---|
| `GET /demo-slots?from=&to=&status=&skillId=&teacherProfileId=&available=true&page=` | `available`, `booked`, `localDate`, `localStartTime` |
| `POST /demo-slots` | `{ skillId, mainTeacherProfileId, date, startTime, timezone?, durationMinutes (15–240, 15-min steps), mode: ONE_TO_ONE\|GROUP, capacity, notes? }` — future; Main Teacher active + qualified (`TEACHER_NOT_MAIN`, `TEACHER_NOT_QUALIFIED`); one-to-one ⇒ capacity 1; no overlapping demos for the teacher (`SCHEDULE_CONFLICT`) |
| `GET /demo-slots/:id` | slot + bookings (lead name/phone/status, evaluation status) |
| `PATCH /demo-slots/:id` | scheduled slots only; capacity ≥ live bookings; skill locked once booked |
| `PATCH /demo-slots/:id/status` | `{ status: COMPLETED\|CANCELLED, reason? }` — cancel (reason required) cancels BOOKED bookings and returns their leads to CONTACTED |

## Demo bookings & evaluations

| Method & path | Who | Notes |
|---|---|---|
| `GET /demo-bookings?leadId=&demoSlotId=&status=` | Admin; Main Teacher (own slots) | |
| `POST /demo-bookings` | Admin | `{ leadId, demoSlotId, notes? }` — slot row locked: `SLOT_NOT_BOOKABLE`, `SLOT_FULL`, `DUPLICATE_BOOKING`, `SKILL_MISMATCH`; lead → DEMO_BOOKED |
| `PATCH /demo-bookings/:id` | Admin (all), slot's Main Teacher (attendance) | `{ status?: ATTENDED\|ABSENT\|CANCELLED, notes?, reason? }` — attendance only after the start; cancel needs a reason; history kept |
| `POST /demo-bookings/:id/evaluation` | the slot's Main Teacher only | `{ evaluationStatus, skillLevel, learningReadiness?, performanceNotes, recommendation, recommendedSubTeacherProfileId?, recommendationReason? }` — once per booking (`EVALUATION_EXISTS`), only after the demo; booking → ATTENDED, lead → DEMO_DONE. Recommendation creates **no** assignment |
| `GET /demo-bookings/:id/evaluation` | Admin, slot's Main Teacher | |

# Module 5 — Batches & scheduling

Reads are relationship-scoped:
- Admin and Main Teacher: everything.
- Sub-Teacher: batches where they are primary or preferred substitute, and sessions they teach.
- Student: their own batches and sessions.

Every change is Admin-only.

## Batches

| Method & path | Notes |
|---|---|
| `GET /batches?search=&skillId=&teacherProfileId=&status=&startFrom=&startTo=&endFrom=&endTo=&sort=name\|startDate\|endDate\|createdAt&order=&page=` | rows include `activeMembers`, `upcomingSessions` |
| `POST /batches` | `{ name, skillId, primaryTeacherProfileId, startDate, endDate, description?, schedules: [{ dayOfWeek 1–7, startTime "HH:MM", durationMinutes 60\|120, timezone? }] }` — active skill, qualified active teacher, mandatory end ≥ start, end not past; sessions generated immediately |
| `GET /batches/:id` | `view` (full/teacher/member), preferred substitutes |
| `PATCH /batches/:id` | `{ name?, description?, startDate? (UPCOMING only), endDate?, primaryTeacherProfileId?, reason? }` — shortening cancels later sessions; a new primary teacher takes over future non-substituted sessions |
| `PATCH /batches/:id/status` | `{ status, reason }` — UPCOMING→ACTIVE/INACTIVE, ACTIVE→COMPLETED/INACTIVE, INACTIVE→UPCOMING/ACTIVE; COMPLETED terminal. COMPLETED/INACTIVE end schedules and cancel future sessions; COMPLETED closes memberships |
| `POST /batches/:id/generate-sessions` | extend the horizon now (idempotent) |

## Memberships

| Method & path | Notes |
|---|---|
| `GET /batches/:id/members?status=active\|ended\|all` | teachers see current members' names only |
| `POST /batches/:id/members` | `{ enrollmentId, reason? }` — `ENROLLMENT_INACTIVE`, `SKILL_MISMATCH`, `BATCH_NOT_ACCEPTING`, `ALREADY_IN_BATCH` |
| `PATCH /batch-memberships/:id` | move: `{ batchId, reason }` — closes the old row and opens a new one atomically |
| `PATCH /batch-memberships/:id/close` | `{ reason }` |
| `GET /enrollments/:id/batch-history` | all memberships of an enrollment |

## Preferred substitutes

| Method & path | Notes |
|---|---|
| `GET /batches/:id/substitutes` | Admin also sees removed rows |
| `POST /batches/:id/substitutes` | `{ teacherProfileId }` — active, qualified, not the primary; re-adding reactivates |
| `DELETE /batches/:id/substitutes/:substituteId` | soft removal (`removedAt`) |

## Schedules

| Method & path | Notes |
|---|---|
| `GET /batches/:id/schedules` | all versions |
| `POST /batches/:id/schedules` | `{ dayOfWeek, startTime, durationMinutes 60\|120, timezone?, effectiveFrom? }` — within batch dates; no overlap (`SCHEDULE_CONFLICT`) |
| `PATCH /batch-schedules/:id` | change → new version: `{ dayOfWeek?, startTime?, durationMinutes?, timezone?, effectiveFrom?, reason? }`. The old version is ENDED (with `replacedById`); its scheduled sessions from `effectiveFrom` are cancelled with a reason (kept); new sessions are generated |
| `PATCH /batch-schedules/:id/end` | `{ effectiveUntil?, reason }` |

## Class sessions

| Method & path | Who | Notes |
|---|---|---|
| `GET /class-sessions?from=&to=&batchId=&skillId=&teacherProfileId=&status=&sessionType=&page=&pageSize≤500` | scoped | `from`/`to` ISO instants, max 100 days. Meeting URLs only for staff of that session |
| `GET /class-sessions/:id` | scoped | `access`: full / teacher / substitute / student. Roster: full has contact info; teacher and substitute get names + skill; students get no roster |
| `POST /class-sessions/:id/join` | anyone with access | returns `{ meetingProvider, meetingUrl }` only while SCHEDULED and from `JOIN_WINDOW_MINUTES` before start to end (Admin: any time) |
| `POST /class-sessions/:id/substitute` | Admin | `{ teacherProfileId, reason? }` — active + qualified; scheduled teacher and batch primary unchanged; history row kept |
| `POST /class-sessions/:id/reschedule` | Admin | `{ date, startTime, timezone?, durationMinutes?, teacherProfileId?, reason }` — creates a new linked session; original → RESCHEDULED |
| `POST /class-sessions/:id/cancel` | Admin | `{ reason }` |
| `PATCH /class-sessions/:id/meeting` | Admin | `{ meetingProvider: GOOGLE_MEET\|ZOOM\|OTHER\|null, meetingUrl: https URL\|null }` |
| `POST /batches/:id/make-up-sessions` | Admin | `{ date, startTime, timezone?, durationMinutes 60\|120, teacherProfileId, enrollmentIds[], originalSessionId?, reason? }` — explicit roster of current members (or members at the original session) |

# Module 6 — Packages, payments & receipts

Money travels as strings with two decimals (`"1500.00"`, INR). All package, payment, receipt and settings endpoints are **Admin-only**. Students and teachers read entitlements only through `GET /enrollments/:id/packages`.

| Code | HTTP | Meaning |
|---|---|---|
| `OPEN_PACKAGE_EXISTS` | 409 | The enrollment already has a PENDING/ACTIVE package (`details.packageId`) |
| `PACKAGE_STATE` | 409 | Operation not allowed in the package's status |
| `INSUFFICIENT_UNITS` | 409 | A ledger write would make the balance negative (`details.remaining/required`) |
| `NO_ELIGIBLE_PACKAGE` | 409 / in finalization details | No ACTIVE package whose inclusive window covers the session date (expiry is checked against today even if the expiry job has not run) |
| `UNSUPPORTED_DURATION` | 422 | The package's policy snapshot has no unit rule for this class length (V1: 60 → 1, 120 → 2) |
| `REFUND_NOT_ALLOWED` | 409 / 422 | Package not PENDING/ACTIVE or not the latest; or amount ≠ the full refundable amount |
| `ALREADY_REFUNDED` | 409 | The payment already has a refund |
| `RECEIPT_EXISTS` | 409 | The payment already has an ISSUED receipt (void it first) |

## Settings

| Method & path | Notes |
|---|---|
| `GET /settings/:key` | `package-policy` · `attendance-policy` · `business-profile` (defaults merged in) |
| `PATCH /settings/:key` | `{ value: {partial}, reason }` — validated, audited with before/after. Existing packages and finalized attendance keep their snapshots |

Defaults: package-policy `{ defaultUnits: 8, defaultValidityDays: 28, allowCustomUnits: true, allowCustomValidity: true, unitsByDuration: { "60": 1, "120": 2 } }`; attendance-policy `{ cancellationNoticeHours: 24, chargeOnTimeCancellation: false, chargeLateCancellation: true, chargeNoShow: true }`.

## Packages

| Method & path | Notes |
|---|---|
| `GET /packages?search=&status=&skillId=&enrollmentId=&expiringWithinDays=&page=` | rows include ledger-derived units and the derived `financial` block |
| `GET /packages/summary` | counts by status, expiring within 7 days, total outstanding on open packages |
| `POST /packages` | `{ enrollmentId, amountDue, unitsTotal?, validityDays?, notes? }` — enrollment ACTIVE, no open package; PENDING; policy snapshotted; **no units yet** |
| `GET /packages/:id` | detail + expiry history |
| `PATCH /packages/:id` | PENDING only: `{ amountDue?, unitsTotal?, validityDays?, notes?, reason? }` |
| `POST /packages/:id/activate` | `{ startDate?, reason? }` — reason required unless PAID/OVERPAID. Window = `[start, start + validityDays − 1]` (inclusive, school zone). Writes the single `GRANT` (`grant:<id>`) |
| `POST /packages/:id/cancel` | `{ reason }` — PENDING/ACTIVE; ledger, payments and attendance untouched |
| `POST /packages/:id/extend` | `{ days \| newExpiryDate, reason }` — ACTIVE or EXPIRED; immutable `PackageExpiryChange`; an EXPIRED package is reopened if the open slot is free |
| `POST /packages/:id/adjust-units` | `{ unitsDelta ≠ 0, reason }` — ACTIVE; append-only `ADJUSTMENT`; reaching 0 completes the package |
| `GET /packages/:id/ledger` | entries with running balance and linked session |
| `GET /packages/:id/payments` | payments with adjustments, refund and receipts |
| `GET /enrollments/:id/packages` | Admin: full rows. Student (own) / Main Teacher: units, status, validity — no money. Sub-Teacher with an open assignment: `{ id, code, status, unitsRemaining, expiryDate }` only |

Financial state is derived, never stored: `netPaid = Σ payments + Σ adjustments − Σ refunds`, `outstanding = amountDue − netPaid` → `UNPAID` / `PARTIALLY_PAID` / `PAID` / `OVERPAID`.

## Payments

| Method & path | Notes |
|---|---|
| `GET /payments?packageId=&method=&from=&to=&search=&page=` | `meta.totalsByMethod`, `meta.totalAmount` for the filter |
| `POST /payments` | `{ packageId, amount > 0, paymentMethod: CASH\|UPI\|BANK_TRANSFER\|OTHER, methodDescription (required for OTHER), transactionReference?, paymentDate (not future), notes?, issueReceipt? = true }` → `{ paymentId, receiptId, receiptNumber, financial }`. Not on CANCELLED packages |
| `GET /payments/:id` | |
| `POST /payments/:id/adjustments` | `{ amount (signed, ≠ 0), adjustmentType: CORRECTION\|WAIVER\|OTHER, reason }` — cannot take a payment below zero or touch a refunded payment |
| `POST /payments/:id/refunds` | `{ amount, reason, refundDate, refundReference? }` — **full refund only** (= payment + its adjustments), once; never changes units |
| `POST /payments/:id/receipt` | `{ replacesReceiptId? }` — issue (or reissue after a void) |

## Receipts

| Method & path | Notes |
|---|---|
| `GET /receipts?status=&search=&from=&to=&paymentId=&packageId=&page=` | |
| `GET /receipts/:id` | includes the immutable `snapshot` |
| `GET /receipts/:id/pdf[?download=1]` | PDF rendered from the snapshot; voided receipts are watermarked |
| `POST /receipts/:id/void` | `{ reason }` — ISSUED → VOIDED only; the number is never reused |

Numbers: `REC-YYYYMMDD-NNN` per school-local issue date, from an atomic `INSERT … ON CONFLICT DO UPDATE … RETURNING` on `receipt_sequences`.

# Module 7 — Attendance

| Code | HTTP | Meaning |
|---|---|---|
| `ATTENDANCE_FINALIZED` | 409 | Session attendance already finalized |
| `SESSION_NOT_FINALIZABLE` | 409 | Session cancelled/rescheduled, or not started yet |
| `FINALIZATION_FAILED` | 422 | Nothing was saved; `details[]` = `{ attendanceId, enrollmentId, studentName, code, message }` for every failing record (`UNMARKED`, `NO_ELIGIBLE_PACKAGE`, `INSUFFICIENT_UNITS`, `ENROLLMENT_INACTIVE`, `UNSUPPORTED_DURATION`, `INVALID_OVERRIDE`) |
| `ATTENDANCE_NOT_FINALIZED` | 409 | Corrections apply only to finalized records |

## Session attendance (`/class-sessions/:id/attendance…`)

| Method & path | Who | Notes |
|---|---|---|
| `GET /class-sessions/:id/attendance` | anyone with session access | Staff views materialize the roster (idempotent). Students get only their own row. Teachers get `eligibility {eligible, reason}`; Admin/Main Teacher also get package code, units left and expiry |
| `PUT /class-sessions/:id/attendance` | the session's **actual** teacher, Admin | `{ entries: [{ enrollmentId, status, notifiedAt?, cancellationReason?, notes? }] }` — drafts only, no units move. ATTENDED / NO_SHOW only after the start |
| `POST /class-sessions/:id/attendance/mark-all` | same | `{ status: ATTENDED\|NO_SHOW\|TEACHER_CANCELLED }` for all UNMARKED rows |
| `POST /class-sessions/:id/attendance/finalize/preview` | Admin | `{ overrides?: [{ attendanceId, chargeUnits, reason }] }` → per-row charge, package balance after, errors, blockers |
| `POST /class-sessions/:id/attendance/finalize` | Admin | same body — atomic, all-or-nothing |

Charging (policy snapshotted at finalization): ATTENDED → session units; TEACHER_CANCELLED → 0; NO_SHOW → units if `chargeNoShow`; STUDENT_CANCELLED → `ON_TIME` if notified ≥ `cancellationNoticeHours` before the start (else `LATE`), charged per the matching flag. Cancelling a session (`POST /class-sessions/:id/cancel`) finalizes every roster row as TEACHER_CANCELLED with 0 units; rescheduling discards the original session's drafts.

## Records & corrections (`/attendance`)

| Method & path | Who | Notes |
|---|---|---|
| `GET /attendance?status=&finalized=&from=&to=&batchId=&studentProfileId=&page=` | scoped | Admin/Main Teacher all; teachers their sessions; students their own |
| `GET /attendance/summary` | scoped | pending, overdue (`ATTENDANCE_OVERDUE_HOURS`), finalized last 7 days, last-30-day status counts |
| `GET /attendance/pending-sessions?overdueOnly=&page=` | scoped | started, SCHEDULED, not finalized |
| `GET /attendance/:id` | scoped | Admin also gets corrections and ledger entries |
| `POST /attendance/:id/corrections/preview` | Admin | `{ status, notifiedAt?, chargeUnits?, reason }` → ledger effect; nothing written |
| `POST /attendance/:id/corrections` | Admin | REVERSAL on the **original** package, replacement CONSUMPTION (original package if any, else the currently eligible one), immutable `AttendanceCorrection` row |
| `GET /students/:id/attendance?enrollmentId=&page=` | student policy | Sub-Teachers: only enrollments they currently teach |
