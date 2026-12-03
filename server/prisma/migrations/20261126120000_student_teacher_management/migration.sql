-- Safety guard: Module 1 never stored photos in this column; abort instead of losing data.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "student_profiles" WHERE "profile_photo" IS NOT NULL) THEN
    RAISE EXCEPTION 'student_profiles.profile_photo contains data; migrate it to stored_files before applying this migration';
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "SkillStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "StoredFilePurpose" AS ENUM ('PROFILE_PHOTO', 'IDENTITY_DOCUMENT');

-- CreateEnum
CREATE TYPE "IdentityDocumentType" AS ENUM ('AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENSE', 'VOTER_ID', 'OTHER');

-- DropIndex
DROP INDEX "guardians_student_profile_id_idx";

-- AlterTable
ALTER TABLE "guardians" ADD COLUMN     "deactivated_at" TIMESTAMP(3),
ADD COLUMN     "deactivated_by_user_id" UUID,
ADD COLUMN     "deactivation_reason" VARCHAR(500);

-- AlterTable
ALTER TABLE "student_profiles" DROP COLUMN "profile_photo",
ADD COLUMN     "area" VARCHAR(120),
ADD COLUMN     "city" VARCHAR(80),
ADD COLUMN     "pin_code" VARCHAR(10),
ADD COLUMN     "state" VARCHAR(80);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "profile_photo_file_id" UUID;

-- CreateTable
CREATE TABLE "skills" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500),
    "status" "SkillStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL,
    "student_profile_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "enrolled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inactivated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollment_status_changes" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "from_status" "EnrollmentStatus",
    "to_status" "EnrollmentStatus" NOT NULL,
    "reason" VARCHAR(500),
    "changed_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enrollment_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_skills" (
    "id" UUID NOT NULL,
    "teacher_profile_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),
    "removed_by_user_id" UUID,

    CONSTRAINT "teacher_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_assignments" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "teacher_profile_id" UUID NOT NULL,
    "assigned_by_user_id" UUID NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_at" TIMESTAMP(3),
    "reason" VARCHAR(500),
    "ended_by_user_id" UUID,
    "end_reason" VARCHAR(500),
    "open_enrollment_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_recommendations" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "recommended_teacher_profile_id" UUID NOT NULL,
    "recommended_by_user_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PENDING',
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution_note" VARCHAR(500),
    "assignment_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "purpose" "StoredFilePurpose" NOT NULL,
    "storage_key" VARCHAR(255) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_documents" (
    "id" UUID NOT NULL,
    "student_profile_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "document_type" "IdentityDocumentType" NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_user_id" UUID,
    "revoke_reason" VARCHAR(500),

    CONSTRAINT "identity_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "skills_slug_key" ON "skills"("slug");

-- CreateIndex
CREATE INDEX "skills_status_idx" ON "skills"("status");

-- CreateIndex
CREATE INDEX "enrollments_skill_id_status_idx" ON "enrollments"("skill_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_student_profile_id_skill_id_key" ON "enrollments"("student_profile_id", "skill_id");

-- CreateIndex
CREATE INDEX "enrollment_status_changes_enrollment_id_created_at_idx" ON "enrollment_status_changes"("enrollment_id", "created_at");

-- CreateIndex
CREATE INDEX "teacher_skills_skill_id_removed_at_idx" ON "teacher_skills"("skill_id", "removed_at");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_skills_teacher_profile_id_skill_id_key" ON "teacher_skills"("teacher_profile_id", "skill_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_assignments_open_enrollment_id_key" ON "teacher_assignments"("open_enrollment_id");

-- CreateIndex
CREATE INDEX "teacher_assignments_enrollment_id_start_at_idx" ON "teacher_assignments"("enrollment_id", "start_at");

-- CreateIndex
CREATE INDEX "teacher_assignments_teacher_profile_id_end_at_idx" ON "teacher_assignments"("teacher_profile_id", "end_at");

-- CreateIndex
CREATE INDEX "teacher_recommendations_enrollment_id_status_idx" ON "teacher_recommendations"("enrollment_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "identity_documents_file_id_key" ON "identity_documents"("file_id");

-- CreateIndex
CREATE INDEX "identity_documents_student_profile_id_revoked_at_idx" ON "identity_documents"("student_profile_id", "revoked_at");

-- CreateIndex
CREATE INDEX "guardians_student_profile_id_deactivated_at_idx" ON "guardians"("student_profile_id", "deactivated_at");

-- CreateIndex
CREATE INDEX "student_profiles_city_idx" ON "student_profiles"("city");

-- CreateIndex
CREATE UNIQUE INDEX "users_profile_photo_file_id_key" ON "users"("profile_photo_file_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_profile_photo_file_id_fkey" FOREIGN KEY ("profile_photo_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_profile_id_fkey" FOREIGN KEY ("student_profile_id") REFERENCES "student_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_status_changes" ADD CONSTRAINT "enrollment_status_changes_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_skills" ADD CONSTRAINT "teacher_skills_teacher_profile_id_fkey" FOREIGN KEY ("teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_skills" ADD CONSTRAINT "teacher_skills_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_teacher_profile_id_fkey" FOREIGN KEY ("teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_recommendations" ADD CONSTRAINT "teacher_recommendations_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_recommendations" ADD CONSTRAINT "teacher_recommendations_recommended_teacher_profile_id_fkey" FOREIGN KEY ("recommended_teacher_profile_id") REFERENCES "teacher_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_recommendations" ADD CONSTRAINT "teacher_recommendations_recommended_by_user_id_fkey" FOREIGN KEY ("recommended_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_documents" ADD CONSTRAINT "identity_documents_student_profile_id_fkey" FOREIGN KEY ("student_profile_id") REFERENCES "student_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_documents" ADD CONSTRAINT "identity_documents_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- An assignment is open exactly when open_enrollment_id mirrors enrollment_id.
-- Together with the UNIQUE index on open_enrollment_id this guarantees at most one
-- open teacher assignment per enrollment at the database level.
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_open_consistency_chk"
  CHECK (
    ("end_at" IS NULL AND "open_enrollment_id" = "enrollment_id")
    OR ("end_at" IS NOT NULL AND "open_enrollment_id" IS NULL)
  );

-- Assignment periods must be well-formed.
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_period_chk"
  CHECK ("end_at" IS NULL OR "end_at" >= "start_at");
