-- Fix: the original CHECK let an open row (end_at NULL) have open_enrollment_id NULL,
-- because "NULL = enrollment_id" evaluates to NULL and a NULL CHECK result passes.
-- That row would escape the UNIQUE(open_enrollment_id) slot. Make the rule NULL-safe.
ALTER TABLE "teacher_assignments" DROP CONSTRAINT "teacher_assignments_open_consistency_chk";

ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_open_consistency_chk"
  CHECK (
    ("end_at" IS NULL AND "open_enrollment_id" IS NOT NULL AND "open_enrollment_id" = "enrollment_id")
    OR ("end_at" IS NOT NULL AND "open_enrollment_id" IS NULL)
  );
