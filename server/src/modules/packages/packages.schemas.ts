import { PackageStatus, PaymentAdjustmentType, PaymentMethod, ReceiptStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { isoDateSchema, optionalReasonSchema, reasonSchema } from '../../common/validation.js';
import { amountSchema } from '../../utils/money.js';

const units = z.coerce.number().int().min(1, 'At least 1 unit').max(200, 'At most 200 units');
const validity = z.coerce.number().int().min(1, 'At least 1 day').max(366, 'At most 366 days');
const notes = z.string().trim().max(1000);

export const listPackagesQuerySchema = z.object({
  ...paginationQueryShape,
  search: z.string().trim().max(100).optional(),
  status: z.enum(PackageStatus).optional(),
  skillId: z.uuid().optional(),
  enrollmentId: z.uuid().optional(),
  expiringWithinDays: z.coerce.number().int().min(0).max(90).optional(),
});

export const createPackageSchema = z.object({
  enrollmentId: z.uuid(),
  amountDue: amountSchema({ min: 'non-negative' }),
  unitsTotal: units.optional(),
  validityDays: validity.optional(),
  notes: notes.optional(),
});

export const updatePackageSchema = z
  .object({
    amountDue: amountSchema({ min: 'non-negative' }).optional(),
    unitsTotal: units.optional(),
    validityDays: validity.optional(),
    notes: notes.nullable().optional(),
    reason: optionalReasonSchema,
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), 'Nothing to update');

export const activatePackageSchema = z.object({
  startDate: isoDateSchema.optional(),
  reason: optionalReasonSchema,
});

export const cancelPackageSchema = z.object({ reason: reasonSchema });

export const extendPackageSchema = z
  .object({
    days: z.coerce.number().int().min(1).max(365).optional(),
    newExpiryDate: isoDateSchema.optional(),
    reason: reasonSchema,
  })
  .refine((v) => (v.days === undefined) !== (v.newExpiryDate === undefined), 'Provide either days or newExpiryDate');

export const adjustUnitsSchema = z.object({
  unitsDelta: z.coerce
    .number()
    .int()
    .min(-200)
    .max(200)
    .refine((v) => v !== 0, 'Units cannot be zero'),
  reason: reasonSchema,
});

export const listPaymentsQuerySchema = z.object({
  ...paginationQueryShape,
  packageId: z.uuid().optional(),
  method: z.enum(PaymentMethod).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  search: z.string().trim().max(100).optional(),
});

export const recordPaymentSchema = z
  .object({
    packageId: z.uuid(),
    amount: amountSchema({ min: 'positive' }),
    paymentMethod: z.enum(PaymentMethod),
    methodDescription: z.string().trim().max(100).optional(),
    transactionReference: z.string().trim().max(100).optional(),
    paymentDate: isoDateSchema,
    notes: notes.optional(),
    issueReceipt: z.boolean().optional(),
  })
  .refine((v) => v.paymentMethod !== PaymentMethod.OTHER || (v.methodDescription && v.methodDescription.length > 0), {
    message: 'Describe the payment method',
    path: ['methodDescription'],
  });

export const adjustPaymentSchema = z.object({
  amount: amountSchema({ min: 'non-zero' }),
  adjustmentType: z.enum(PaymentAdjustmentType),
  reason: reasonSchema,
});

export const refundPaymentSchema = z.object({
  amount: amountSchema({ min: 'positive' }),
  reason: reasonSchema,
  refundDate: isoDateSchema,
  refundReference: z.string().trim().max(100).optional(),
});

export const issueReceiptSchema = z.object({ replacesReceiptId: z.uuid().optional() });

export const listReceiptsQuerySchema = z.object({
  ...paginationQueryShape,
  status: z.enum(ReceiptStatus).optional(),
  paymentId: z.uuid().optional(),
  packageId: z.uuid().optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  search: z.string().trim().max(100).optional(),
});

export const voidReceiptSchema = z.object({ reason: reasonSchema });
