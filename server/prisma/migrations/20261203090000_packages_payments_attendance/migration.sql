-- CreateEnum
CREATE TYPE "PackageStatus" AS ENUM ('PENDING', 'ACTIVE', 'COMPLETED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('GRANT', 'CONSUMPTION', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentAdjustmentType" AS ENUM ('CORRECTION', 'WAIVER', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpiryChangeType" AS ENUM ('EXTEND_DAYS', 'SET_DATE');

-- CreateEnum
CREATE TYPE "ReceiptStatus" AS ENUM ('ISSUED', 'VOIDED');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('UNMARKED', 'ATTENDED', 'STUDENT_CANCELLED', 'TEACHER_CANCELLED', 'NO_SHOW');

-- AlterTable
ALTER TABLE "class_sessions" ADD COLUMN     "attendance_finalized_at" TIMESTAMP(3),
ADD COLUMN     "attendance_finalized_by_user_id" UUID;

-- CreateTable
CREATE TABLE "system_settings" (
    "key" VARCHAR(80) NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "packages" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "units_total" INTEGER NOT NULL,
    "validity_days" INTEGER NOT NULL,
    "amount_due" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "status" "PackageStatus" NOT NULL DEFAULT 'PENDING',
    "start_date" DATE,
    "expiry_date" DATE,
    "activated_at" TIMESTAMP(3),
    "activated_by_user_id" UUID,
    "activation_reason" VARCHAR(500),
    "completed_at" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_user_id" UUID,
    "cancel_reason" VARCHAR(500),
    "notes" VARCHAR(1000),
    "policy_snapshot" JSONB NOT NULL,
    "open_enrollment_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_ledger_entries" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "attendance_id" UUID,
    "entry_type" "LedgerEntryType" NOT NULL,
    "units_delta" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "reference_entry_id" UUID,
    "correction_id" UUID,
    "idempotency_key" VARCHAR(120) NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unit_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_expiry_changes" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "previous_expiry_date" DATE NOT NULL,
    "new_expiry_date" DATE NOT NULL,
    "change_type" "ExpiryChangeType" NOT NULL,
    "days_extended" INTEGER,
    "reason" VARCHAR(500) NOT NULL,
    "changed_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "package_expiry_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "method_description" VARCHAR(120),
    "transaction_reference" VARCHAR(120),
    "payment_date" DATE NOT NULL,
    "notes" VARCHAR(1000),
    "recorded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_adjustments" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "adjustment_type" "PaymentAdjustmentType" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "refund_reference" VARCHAR(120),
    "reason" VARCHAR(500) NOT NULL,
    "refund_date" DATE NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" UUID NOT NULL,
    "receipt_number" VARCHAR(24) NOT NULL,
    "payment_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "issue_date" DATE NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "student_name_snapshot" VARCHAR(120) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "status" "ReceiptStatus" NOT NULL DEFAULT 'ISSUED',
    "voided_at" TIMESTAMP(3),
    "void_reason" VARCHAR(500),
    "voided_by_user_id" UUID,
    "replaces_receipt_id" UUID,
    "active_payment_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_sequences" (
    "sequence_date" DATE NOT NULL,
    "last_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "receipt_sequences_pkey" PRIMARY KEY ("sequence_date")
);

-- CreateTable
CREATE TABLE "attendance" (
    "id" UUID NOT NULL,
    "class_session_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'UNMARKED',
    "notified_at" TIMESTAMP(3),
    "cancellation_reason" VARCHAR(500),
    "notes" VARCHAR(1000),
    "marked_by_user_id" UUID,
    "marked_at" TIMESTAMP(3),
    "policy_snapshot" JSONB,
    "cancellation_timing" VARCHAR(10),
    "policy_charge_units" INTEGER,
    "override_reason" VARCHAR(500),
    "charge_units" INTEGER,
    "charged_package_id" UUID,
    "finalized_at" TIMESTAMP(3),
    "finalized_by_user_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "attendance_id" UUID NOT NULL,
    "previous_status" "AttendanceStatus" NOT NULL,
    "new_status" "AttendanceStatus" NOT NULL,
    "previous_charge_units" INTEGER NOT NULL,
    "new_charge_units" INTEGER NOT NULL,
    "previous_package_id" UUID,
    "new_package_id" UUID,
    "reversal_entry_id" UUID,
    "replacement_entry_id" UUID,
    "previous_snapshot" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "corrected_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "packages_open_enrollment_id_key" ON "packages"("open_enrollment_id");

-- CreateIndex
CREATE INDEX "packages_enrollment_id_created_at_idx" ON "packages"("enrollment_id", "created_at");

-- CreateIndex
CREATE INDEX "packages_status_expiry_date_idx" ON "packages"("status", "expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "unit_ledger_entries_idempotency_key_key" ON "unit_ledger_entries"("idempotency_key");

-- CreateIndex
CREATE INDEX "unit_ledger_entries_package_id_created_at_idx" ON "unit_ledger_entries"("package_id", "created_at");

-- CreateIndex
CREATE INDEX "unit_ledger_entries_attendance_id_idx" ON "unit_ledger_entries"("attendance_id");

-- CreateIndex
CREATE INDEX "package_expiry_changes_package_id_created_at_idx" ON "package_expiry_changes"("package_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_package_id_payment_date_idx" ON "payments"("package_id", "payment_date");

-- CreateIndex
CREATE INDEX "payments_payment_date_idx" ON "payments"("payment_date");

-- CreateIndex
CREATE INDEX "payment_adjustments_package_id_idx" ON "payment_adjustments"("package_id");

-- CreateIndex
CREATE INDEX "payment_adjustments_payment_id_idx" ON "payment_adjustments"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_payment_id_key" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "refunds_package_id_idx" ON "refunds"("package_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_receipt_number_key" ON "receipts"("receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_replaces_receipt_id_key" ON "receipts"("replaces_receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_active_payment_id_key" ON "receipts"("active_payment_id");

-- CreateIndex
CREATE INDEX "receipts_issue_date_idx" ON "receipts"("issue_date");

-- CreateIndex
CREATE INDEX "receipts_payment_id_idx" ON "receipts"("payment_id");

-- CreateIndex
CREATE INDEX "attendance_enrollment_id_idx" ON "attendance"("enrollment_id");

-- CreateIndex
CREATE INDEX "attendance_status_idx" ON "attendance"("status");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_class_session_id_enrollment_id_key" ON "attendance"("class_session_id", "enrollment_id");

-- CreateIndex
CREATE INDEX "attendance_corrections_attendance_id_created_at_idx" ON "attendance_corrections"("attendance_id", "created_at");

-- AddForeignKey
ALTER TABLE "packages" ADD CONSTRAINT "packages_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_ledger_entries" ADD CONSTRAINT "unit_ledger_entries_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_ledger_entries" ADD CONSTRAINT "unit_ledger_entries_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "attendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_ledger_entries" ADD CONSTRAINT "unit_ledger_entries_reference_entry_id_fkey" FOREIGN KEY ("reference_entry_id") REFERENCES "unit_ledger_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_expiry_changes" ADD CONSTRAINT "package_expiry_changes_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_adjustments" ADD CONSTRAINT "payment_adjustments_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_adjustments" ADD CONSTRAINT "payment_adjustments_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_replaces_receipt_id_fkey" FOREIGN KEY ("replaces_receipt_id") REFERENCES "receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_class_session_id_fkey" FOREIGN KEY ("class_session_id") REFERENCES "class_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_charged_package_id_fkey" FOREIGN KEY ("charged_package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "attendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Accounting integrity (CHECKs and triggers are invisible to Prisma, so they are
-- never dropped as drift). All CHECKs are NULL-safe.
-- ---------------------------------------------------------------------------

-- Packages: one open (PENDING/ACTIVE) package per enrollment via open_enrollment_id.
ALTER TABLE "packages" ADD CONSTRAINT "packages_open_consistency_chk"
  CHECK (
    ("status" IN ('PENDING', 'ACTIVE') AND "open_enrollment_id" IS NOT NULL AND "open_enrollment_id" = "enrollment_id")
    OR ("status" NOT IN ('PENDING', 'ACTIVE') AND "open_enrollment_id" IS NULL)
  );
ALTER TABLE "packages" ADD CONSTRAINT "packages_values_chk"
  CHECK ("units_total" >= 1 AND "validity_days" >= 1 AND "amount_due" >= 0);
-- Active and later states have a validity window; it is ordered.
ALTER TABLE "packages" ADD CONSTRAINT "packages_dates_chk"
  CHECK (
    ("status" IN ('PENDING') OR "status" = 'CANCELLED' OR ("start_date" IS NOT NULL AND "expiry_date" IS NOT NULL))
    AND ("expiry_date" IS NULL OR "start_date" IS NULL OR "expiry_date" >= "start_date")
  );

-- Ledger sign conventions.
ALTER TABLE "unit_ledger_entries" ADD CONSTRAINT "unit_ledger_entries_sign_chk"
  CHECK (
    ("entry_type" = 'GRANT' AND "units_delta" > 0)
    OR ("entry_type" = 'CONSUMPTION' AND "units_delta" < 0 AND "attendance_id" IS NOT NULL)
    OR ("entry_type" = 'REVERSAL' AND "units_delta" <> 0 AND "reference_entry_id" IS NOT NULL)
    OR ("entry_type" = 'ADJUSTMENT' AND "units_delta" <> 0)
  );

-- Money.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_other_method_chk"
  CHECK ("payment_method" <> 'OTHER' OR ("method_description" IS NOT NULL AND length(trim("method_description")) > 0));
ALTER TABLE "payment_adjustments" ADD CONSTRAINT "payment_adjustments_amount_chk" CHECK ("amount" <> 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_chk" CHECK ("amount" > 0);

-- Receipts: active_payment_id mirrors payment_id exactly while ISSUED.
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_active_consistency_chk"
  CHECK (
    ("status" = 'ISSUED' AND "active_payment_id" IS NOT NULL AND "active_payment_id" = "payment_id" AND "voided_at" IS NULL)
    OR ("status" = 'VOIDED' AND "active_payment_id" IS NULL AND "voided_at" IS NOT NULL AND "void_reason" IS NOT NULL)
  );
ALTER TABLE "receipt_sequences" ADD CONSTRAINT "receipt_sequences_positive_chk" CHECK ("last_number" >= 1);

-- Attendance: a finalized row always carries its charge decision.
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_finalized_chk"
  CHECK ("finalized_at" IS NULL OR ("charge_units" IS NOT NULL AND "charge_units" >= 0 AND "status" <> 'UNMARKED'));
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_charge_package_chk"
  CHECK ("charge_units" IS NULL OR "charge_units" = 0 OR "charged_package_id" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- Append-only history: UPDATE and DELETE are rejected by the database itself.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION llp_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER unit_ledger_entries_append_only BEFORE UPDATE OR DELETE ON "unit_ledger_entries" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();
CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();
CREATE TRIGGER payment_adjustments_append_only BEFORE UPDATE OR DELETE ON "payment_adjustments" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();
CREATE TRIGGER refunds_append_only BEFORE UPDATE OR DELETE ON "refunds" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();
CREATE TRIGGER package_expiry_changes_append_only BEFORE UPDATE OR DELETE ON "package_expiry_changes" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();
CREATE TRIGGER attendance_corrections_append_only BEFORE UPDATE OR DELETE ON "attendance_corrections" FOR EACH ROW EXECUTE FUNCTION llp_forbid_mutation();

-- Receipts are never deleted; the only permitted update is ISSUED -> VOIDED.
CREATE OR REPLACE FUNCTION llp_receipts_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'receipts cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'ISSUED' OR NEW."status" <> 'VOIDED'
     OR NEW."receipt_number" <> OLD."receipt_number" OR NEW."payment_id" <> OLD."payment_id"
     OR NEW."amount" <> OLD."amount" OR NEW."snapshot"::text <> OLD."snapshot"::text
     OR NEW."issue_date" <> OLD."issue_date" OR NEW."student_name_snapshot" <> OLD."student_name_snapshot" THEN
    RAISE EXCEPTION 'issued receipts cannot be edited; void and reissue instead' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER receipts_guard BEFORE UPDATE OR DELETE ON "receipts" FOR EACH ROW EXECUTE FUNCTION llp_receipts_guard();

-- Backstop: no ledger insert may leave a package with a negative balance.
CREATE OR REPLACE FUNCTION llp_ledger_non_negative() RETURNS trigger AS $$
DECLARE balance integer;
BEGIN
  SELECT COALESCE(SUM("units_delta"), 0) INTO balance FROM "unit_ledger_entries" WHERE "package_id" = NEW."package_id";
  IF balance < 0 THEN
    RAISE EXCEPTION 'unit ledger balance for package % would become negative (%)', NEW."package_id", balance USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER unit_ledger_entries_non_negative AFTER INSERT ON "unit_ledger_entries" FOR EACH ROW EXECUTE FUNCTION llp_ledger_non_negative();
