-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'DEMO_BOOKED', 'DEMO_DONE', 'CONVERTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "LeadInteractionType" AS ENUM ('PHONE_CALL', 'WHATSAPP', 'EMAIL', 'IN_PERSON', 'OTHER');

-- CreateEnum
CREATE TYPE "LeadSourceStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "DemoMode" AS ENUM ('ONE_TO_ONE', 'GROUP');

-- CreateEnum
CREATE TYPE "DemoSlotStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DemoBookingStatus" AS ENUM ('BOOKED', 'ATTENDED', 'ABSENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DemoEvaluationStatus" AS ENUM ('SUITABLE', 'NEEDS_PRACTICE', 'NOT_SUITABLE', 'FURTHER_EVALUATION_REQUIRED');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('UPCOMING', 'ACTIVE', 'COMPLETED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "BatchMembershipStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "BatchScheduleStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "ClassSessionType" AS ENUM ('REGULAR', 'MAKE_UP');

-- CreateEnum
CREATE TYPE "ClassSessionStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED');

-- CreateEnum
CREATE TYPE "MeetingProvider" AS ENUM ('GOOGLE_MEET', 'ZOOM', 'OTHER');

-- CreateTable
CREATE TABLE "lead_sources" (
    "id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "status" "LeadSourceStatus" NOT NULL DEFAULT 'ACTIVE',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lead_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "email" VARCHAR(254),
    "interested_skill_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "last_contact_at" TIMESTAMP(3),
    "next_follow_up_at" TIMESTAMP(3),
    "notes" VARCHAR(2000),
    "closed_reason" VARCHAR(500),
    "converted_at" TIMESTAMP(3),
    "converted_student_profile_id" UUID,
    "converted_enrollment_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_status_changes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "from_status" "LeadStatus",
    "to_status" "LeadStatus" NOT NULL,
    "reason" VARCHAR(500),
    "changed_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_interactions" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "interaction_type" "LeadInteractionType" NOT NULL,
    "interaction_date" TIMESTAMP(3) NOT NULL,
    "notes" VARCHAR(2000) NOT NULL,
    "next_follow_up_at" TIMESTAMP(3),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_interactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_slots" (
    "id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "main_teacher_profile_id" UUID NOT NULL,
    "scheduled_start_at" TIMESTAMP(3) NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "mode" "DemoMode" NOT NULL,
    "status" "DemoSlotStatus" NOT NULL DEFAULT 'SCHEDULED',
    "timezone" VARCHAR(64) NOT NULL,
    "notes" VARCHAR(1000),
    "cancel_reason" VARCHAR(500),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "demo_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_bookings" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "demo_slot_id" UUID NOT NULL,
    "status" "DemoBookingStatus" NOT NULL DEFAULT 'BOOKED',
    "booked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "booked_by_user_id" UUID NOT NULL,
    "notes" VARCHAR(1000),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" VARCHAR(500),
    "active_key" VARCHAR(80),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "demo_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_evaluations" (
    "id" UUID NOT NULL,
    "demo_booking_id" UUID NOT NULL,
    "evaluated_by_teacher_profile_id" UUID NOT NULL,
    "evaluation_status" "DemoEvaluationStatus" NOT NULL,
    "skill_level" VARCHAR(120) NOT NULL,
    "learning_readiness" VARCHAR(500),
    "performance_notes" VARCHAR(2000) NOT NULL,
    "recommendation" VARCHAR(1000) NOT NULL,
    "recommended_sub_teacher_profile_id" UUID,
    "recommendation_reason" VARCHAR(500),
    "evaluated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batches" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "skill_id" UUID NOT NULL,
    "primary_teacher_profile_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "description" VARCHAR(1000),
    "status" "BatchStatus" NOT NULL DEFAULT 'UPCOMING',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_memberships" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_at" TIMESTAMP(3),
    "status" "BatchMembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "assigned_by_user_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "ended_by_user_id" UUID,
    "end_reason" VARCHAR(500),
    "open_enrollment_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "batch_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_substitutes" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "teacher_profile_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),
    "removed_by_user_id" UUID,

    CONSTRAINT "batch_substitutes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_schedules" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "status" "BatchScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_user_id" UUID NOT NULL,
    "ended_by_user_id" UUID,
    "ended_at" TIMESTAMP(3),
    "end_reason" VARCHAR(500),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batch_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_sessions" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "batch_schedule_id" UUID,
    "session_type" "ClassSessionType" NOT NULL DEFAULT 'REGULAR',
    "scheduled_start_at" TIMESTAMP(3) NOT NULL,
    "scheduled_end_at" TIMESTAMP(3) NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "scheduled_teacher_profile_id" UUID NOT NULL,
    "actual_teacher_profile_id" UUID NOT NULL,
    "status" "ClassSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "original_session_id" UUID,
    "meeting_provider" "MeetingProvider",
    "meeting_url" VARCHAR(500),
    "timezone" VARCHAR(64) NOT NULL,
    "status_reason" VARCHAR(500),
    "status_changed_by_user_id" UUID,
    "status_changed_at" TIMESTAMP(3),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "class_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_teacher_changes" (
    "id" UUID NOT NULL,
    "class_session_id" UUID NOT NULL,
    "from_teacher_profile_id" UUID NOT NULL,
    "to_teacher_profile_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "changed_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_teacher_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_roster_entries" (
    "id" UUID NOT NULL,
    "class_session_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "added_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_roster_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_sources_slug_key" ON "lead_sources"("slug");

-- CreateIndex
CREATE INDEX "leads_status_idx" ON "leads"("status");

-- CreateIndex
CREATE INDEX "leads_phone_idx" ON "leads"("phone");

-- CreateIndex
CREATE INDEX "leads_next_follow_up_at_idx" ON "leads"("next_follow_up_at");

-- CreateIndex
CREATE INDEX "leads_created_at_idx" ON "leads"("created_at");

-- CreateIndex
CREATE INDEX "leads_interested_skill_id_idx" ON "leads"("interested_skill_id");

-- CreateIndex
CREATE INDEX "lead_status_changes_lead_id_created_at_idx" ON "lead_status_changes"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "lead_interactions_lead_id_interaction_date_idx" ON "lead_interactions"("lead_id", "interaction_date");

-- CreateIndex
CREATE INDEX "demo_slots_scheduled_start_at_idx" ON "demo_slots"("scheduled_start_at");

-- CreateIndex
CREATE INDEX "demo_slots_main_teacher_profile_id_scheduled_start_at_idx" ON "demo_slots"("main_teacher_profile_id", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "demo_slots_status_idx" ON "demo_slots"("status");

-- CreateIndex
CREATE UNIQUE INDEX "demo_bookings_active_key_key" ON "demo_bookings"("active_key");

-- CreateIndex
CREATE INDEX "demo_bookings_demo_slot_id_status_idx" ON "demo_bookings"("demo_slot_id", "status");

-- CreateIndex
CREATE INDEX "demo_bookings_lead_id_status_idx" ON "demo_bookings"("lead_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "demo_evaluations_demo_booking_id_key" ON "demo_evaluations"("demo_booking_id");

-- CreateIndex
CREATE INDEX "batches_status_idx" ON "batches"("status");

-- CreateIndex
CREATE INDEX "batches_skill_id_idx" ON "batches"("skill_id");

-- CreateIndex
CREATE INDEX "batches_primary_teacher_profile_id_idx" ON "batches"("primary_teacher_profile_id");

-- CreateIndex
CREATE INDEX "batches_start_date_end_date_idx" ON "batches"("start_date", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "batch_memberships_open_enrollment_id_key" ON "batch_memberships"("open_enrollment_id");

-- CreateIndex
CREATE INDEX "batch_memberships_batch_id_status_idx" ON "batch_memberships"("batch_id", "status");

-- CreateIndex
CREATE INDEX "batch_memberships_enrollment_id_start_at_idx" ON "batch_memberships"("enrollment_id", "start_at");

-- CreateIndex
CREATE UNIQUE INDEX "batch_substitutes_batch_id_teacher_profile_id_key" ON "batch_substitutes"("batch_id", "teacher_profile_id");

-- CreateIndex
CREATE INDEX "batch_schedules_batch_id_status_idx" ON "batch_schedules"("batch_id", "status");

-- CreateIndex
CREATE INDEX "class_sessions_batch_id_scheduled_start_at_idx" ON "class_sessions"("batch_id", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "class_sessions_scheduled_start_at_idx" ON "class_sessions"("scheduled_start_at");

-- CreateIndex
CREATE INDEX "class_sessions_actual_teacher_profile_id_scheduled_start_at_idx" ON "class_sessions"("actual_teacher_profile_id", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "class_sessions_status_idx" ON "class_sessions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "class_sessions_batch_schedule_id_scheduled_start_at_key" ON "class_sessions"("batch_schedule_id", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "session_teacher_changes_class_session_id_created_at_idx" ON "session_teacher_changes"("class_session_id", "created_at");

-- CreateIndex
CREATE INDEX "session_roster_entries_enrollment_id_idx" ON "session_roster_entries"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_roster_entries_class_session_id_enrollment_id_key" ON "session_roster_entries"("class_session_id", "enrollment_id");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_interested_skill_id_fkey" FOREIGN KEY ("interested_skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_student_profile_id_fkey" FOREIGN KEY ("converted_student_profile_id") REFERENCES "student_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_enrollment_id_fkey" FOREIGN KEY ("converted_enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_status_changes" ADD CONSTRAINT "lead_status_changes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_interactions" ADD CONSTRAINT "lead_interactions_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_slots" ADD CONSTRAINT "demo_slots_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_slots" ADD CONSTRAINT "demo_slots_main_teacher_profile_id_fkey" FOREIGN KEY ("main_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_bookings" ADD CONSTRAINT "demo_bookings_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_bookings" ADD CONSTRAINT "demo_bookings_demo_slot_id_fkey" FOREIGN KEY ("demo_slot_id") REFERENCES "demo_slots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_evaluations" ADD CONSTRAINT "demo_evaluations_demo_booking_id_fkey" FOREIGN KEY ("demo_booking_id") REFERENCES "demo_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_evaluations" ADD CONSTRAINT "demo_evaluations_evaluated_by_teacher_profile_id_fkey" FOREIGN KEY ("evaluated_by_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "demo_evaluations" ADD CONSTRAINT "demo_evaluations_recommended_sub_teacher_profile_id_fkey" FOREIGN KEY ("recommended_sub_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batches" ADD CONSTRAINT "batches_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batches" ADD CONSTRAINT "batches_primary_teacher_profile_id_fkey" FOREIGN KEY ("primary_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_substitutes" ADD CONSTRAINT "batch_substitutes_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_substitutes" ADD CONSTRAINT "batch_substitutes_teacher_profile_id_fkey" FOREIGN KEY ("teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_schedules" ADD CONSTRAINT "batch_schedules_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_batch_schedule_id_fkey" FOREIGN KEY ("batch_schedule_id") REFERENCES "batch_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_scheduled_teacher_profile_id_fkey" FOREIGN KEY ("scheduled_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_actual_teacher_profile_id_fkey" FOREIGN KEY ("actual_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_original_session_id_fkey" FOREIGN KEY ("original_session_id") REFERENCES "class_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_teacher_changes" ADD CONSTRAINT "session_teacher_changes_class_session_id_fkey" FOREIGN KEY ("class_session_id") REFERENCES "class_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_roster_entries" ADD CONSTRAINT "session_roster_entries_class_session_id_fkey" FOREIGN KEY ("class_session_id") REFERENCES "class_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_roster_entries" ADD CONSTRAINT "session_roster_entries_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Integrity rules Prisma cannot express (Prisma ignores CHECK constraints, so
-- they are not treated as drift). All are NULL-safe.
-- ---------------------------------------------------------------------------

-- Demo bookings: active_key is set exactly while the booking is not cancelled.
-- With UNIQUE(active_key) a lead cannot hold two live bookings for the same slot.
ALTER TABLE "demo_bookings" ADD CONSTRAINT "demo_bookings_active_key_chk"
  CHECK (
    ("status" <> 'CANCELLED' AND "active_key" IS NOT NULL
       AND "active_key" = ("demo_slot_id"::text || ':' || "lead_id"::text))
    OR ("status" = 'CANCELLED' AND "active_key" IS NULL)
  );

ALTER TABLE "demo_slots" ADD CONSTRAINT "demo_slots_capacity_chk"
  CHECK ("capacity" >= 1 AND ("mode" <> 'ONE_TO_ONE' OR "capacity" = 1));
ALTER TABLE "demo_slots" ADD CONSTRAINT "demo_slots_duration_chk"
  CHECK ("duration_minutes" BETWEEN 15 AND 240);

-- Batches: mandatory, ordered date range.
ALTER TABLE "batches" ADD CONSTRAINT "batches_date_range_chk" CHECK ("end_date" >= "start_date");

-- Batch memberships: open <=> end_at IS NULL <=> open_enrollment_id mirrors enrollment_id.
-- With UNIQUE(open_enrollment_id): at most one open membership per enrollment.
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_open_consistency_chk"
  CHECK (
    ("end_at" IS NULL AND "status" = 'ACTIVE' AND "open_enrollment_id" IS NOT NULL AND "open_enrollment_id" = "enrollment_id")
    OR ("end_at" IS NOT NULL AND "status" = 'ENDED' AND "open_enrollment_id" IS NULL)
  );
ALTER TABLE "batch_memberships" ADD CONSTRAINT "batch_memberships_period_chk"
  CHECK ("end_at" IS NULL OR "end_at" >= "start_at");

-- Schedules: V1 allows exactly 60- or 120-minute classes; valid weekday/time; ordered range.
ALTER TABLE "batch_schedules" ADD CONSTRAINT "batch_schedules_duration_chk" CHECK ("duration_minutes" IN (60, 120));
ALTER TABLE "batch_schedules" ADD CONSTRAINT "batch_schedules_day_chk" CHECK ("day_of_week" BETWEEN 1 AND 7);
ALTER TABLE "batch_schedules" ADD CONSTRAINT "batch_schedules_time_chk" CHECK ("start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "batch_schedules" ADD CONSTRAINT "batch_schedules_range_chk"
  CHECK ("effective_until" IS NULL OR "effective_until" >= "effective_from");

-- Sessions: 60/120 minutes and a consistent end time.
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_duration_chk" CHECK ("duration_minutes" IN (60, 120));
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_end_chk"
  CHECK ("scheduled_end_at" = "scheduled_start_at" + make_interval(mins => "duration_minutes"));
