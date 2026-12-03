import { PackageStatus, PaymentMethod, type Prisma } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, type PageQuery } from '../../common/pagination.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { Decimal, money, ZERO } from '../../utils/money.js';
import { dateToIso, isoToDate } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { packageCode, schoolToday } from './package.rules.js';
import { issueReceiptInTx } from './receipts.service.js';

type Db = TransactionClient | typeof prisma;

export type FinancialState = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';

/**
 * Financial state is DERIVED, never stored:
 *   netPaid     = Σ payments + Σ signed adjustments − Σ refunds
 *   outstanding = amountDue − netPaid
 * All arithmetic is Decimal.
 */
export async function financialSummaries(db: Db, packages: { id: string; amountDue: Decimal }[]) {
  const ids = packages.map((p) => p.id);
  const [payments, adjustments, refunds] = await Promise.all([
    db.payment.groupBy({ by: ['packageId'], where: { packageId: { in: ids } }, _sum: { amount: true }, _count: { _all: true }, orderBy: { packageId: 'asc' } }),
    db.paymentAdjustment.groupBy({ by: ['packageId'], where: { packageId: { in: ids } }, _sum: { amount: true }, orderBy: { packageId: 'asc' } }),
    db.refund.groupBy({ by: ['packageId'], where: { packageId: { in: ids } }, _sum: { amount: true }, orderBy: { packageId: 'asc' } }),
  ]);
  const pick = (rows: { packageId: string; _sum?: { amount: Decimal | null } }[], id: string) =>
    new Decimal(rows.find((r) => r.packageId === id)?._sum?.amount ?? ZERO);
  return new Map(
    packages.map((p) => {
      const paid = pick(payments, p.id);
      const adjusted = pick(adjustments, p.id);
      const refunded = pick(refunds, p.id);
      const netPaid = paid.plus(adjusted).minus(refunded);
      const outstanding = new Decimal(p.amountDue).minus(netPaid);
      const state: FinancialState = outstanding.lt(0) ? 'OVERPAID' : outstanding.eq(0) ? 'PAID' : netPaid.lte(0) ? 'UNPAID' : 'PARTIALLY_PAID';
      return [
        p.id,
        {
          currency: 'INR',
          amountDue: money(p.amountDue),
          totalPaid: money(paid),
          totalAdjustments: money(adjusted),
          totalRefunded: money(refunded),
          netPaid: money(netPaid),
          outstanding: money(outstanding),
          state,
          /** Unusual balances (e.g. net paid below zero) are surfaced for Admin review. */
          needsReview: netPaid.lt(0),
        },
      ];
    }),
  );
}

export async function financialSummary(db: Db, pkg: { id: string; amountDue: Decimal }) {
  return (await financialSummaries(db, [pkg]))!.get(pkg.id)!;
}

// ---------------------------------------------------------------------------
// Payments (immutable)
// ---------------------------------------------------------------------------

const paymentInclude = {
  package: { include: { enrollment: { include: { skill: { select: { name: true } }, studentProfile: { include: { user: { select: { fullName: true, phone: true } } } } } } } },
  adjustments: { orderBy: { createdAt: 'asc' } },
  refund: true,
  receipts: { orderBy: { issuedAt: 'desc' }, select: { id: true, receiptNumber: true, status: true, issuedAt: true } },
} satisfies Prisma.PaymentInclude;

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

function toPaymentDto(p: PaymentRow, names: Map<string, string>) {
  const sp = p.package.enrollment.studentProfile;
  return {
    id: p.id,
    package: { id: p.packageId, code: packageCode(p.packageId), status: p.package.status },
    student: { id: sp.id, code: studentCode(sp.id), fullName: sp.user.fullName },
    skill: p.package.enrollment.skill.name,
    amount: money(p.amount),
    currency: 'INR',
    paymentMethod: p.paymentMethod,
    methodDescription: p.methodDescription,
    transactionReference: p.transactionReference,
    paymentDate: dateToIso(p.paymentDate),
    notes: p.notes,
    recordedBy: { userId: p.recordedByUserId, fullName: names.get(p.recordedByUserId) ?? 'Unknown' },
    createdAt: p.createdAt,
    adjustments: p.adjustments.map((a) => ({
      id: a.id,
      amount: money(a.amount),
      adjustmentType: a.adjustmentType,
      reason: a.reason,
      createdBy: { userId: a.createdByUserId, fullName: names.get(a.createdByUserId) ?? 'Unknown' },
      createdAt: a.createdAt,
    })),
    refund: p.refund
      ? {
          id: p.refund.id,
          amount: money(p.refund.amount),
          refundReference: p.refund.refundReference,
          reason: p.refund.reason,
          refundDate: dateToIso(p.refund.refundDate),
          createdBy: { userId: p.refund.createdByUserId, fullName: names.get(p.refund.createdByUserId) ?? 'Unknown' },
          createdAt: p.refund.createdAt,
        }
      : null,
    receipts: p.receipts,
  };
}

async function paymentDtos(db: Db, rows: PaymentRow[]) {
  const names = await userNames(db, rows.flatMap((r) => [r.recordedByUserId, ...r.adjustments.map((a) => a.createdByUserId), r.refund?.createdByUserId]));
  return rows.map((r) => toPaymentDto(r, names));
}

export async function listPayments(query: PageQuery & { packageId?: string; method?: PaymentMethod; from?: string; to?: string; search?: string }) {
  const where: Prisma.PaymentWhereInput = {
    ...(query.packageId ? { packageId: query.packageId } : {}),
    ...(query.method ? { paymentMethod: query.method } : {}),
    ...(query.from || query.to ? { paymentDate: { ...(query.from ? { gte: isoToDate(query.from) } : {}), ...(query.to ? { lte: isoToDate(query.to) } : {}) } } : {}),
    ...(query.search
      ? {
          OR: [
            { transactionReference: { contains: query.search, mode: 'insensitive' } },
            { package: { enrollment: { studentProfile: { user: { fullName: { contains: query.search, mode: 'insensitive' } } } } } },
          ],
        }
      : {}),
  };
  const [total, rows, totals] = await prisma.$transaction([
    prisma.payment.count({ where }),
    prisma.payment.findMany({ where, include: paymentInclude, orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }], ...pageArgs(query) }),
    prisma.payment.groupBy({ by: ['paymentMethod'], where, _sum: { amount: true }, orderBy: { paymentMethod: 'asc' } }),
  ]);
  return {
    data: await paymentDtos(prisma, rows),
    meta: {
      ...pageMeta(query, total),
      totalsByMethod: Object.fromEntries(totals.map((t) => [t.paymentMethod, money(t._sum?.amount ?? ZERO)])),
      totalAmount: money(totals.reduce((acc, t) => acc.plus(t._sum?.amount ?? ZERO), ZERO)),
    },
  };
}

export async function getPayment(id: string) {
  const row = await prisma.payment.findUnique({ where: { id }, include: paymentInclude });
  if (!row) throw AppError.notFound('Payment not found');
  return (await paymentDtos(prisma, [row]))[0]!;
}

export async function recordPayment(
  actor: AuthContext,
  input: { packageId: string; amount: Decimal; paymentMethod: PaymentMethod; methodDescription?: string | undefined; transactionReference?: string | undefined; paymentDate: string; notes?: string | undefined; issueReceipt?: boolean | undefined },
  meta: RequestMeta,
) {
  if (input.paymentDate > schoolToday()) throw AppError.badRequest('Payment date cannot be in the future');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${input.packageId}::uuid FOR UPDATE`;
    const pkg = await tx.package.findUnique({ where: { id: input.packageId } });
    if (!pkg) throw AppError.notFound('Package not found');
    if (pkg.status === PackageStatus.CANCELLED) throw new AppError(409, ErrorCode.PACKAGE_STATE, 'Payments cannot be recorded against a cancelled package');
    const payment = await tx.payment.create({
      data: {
        packageId: pkg.id,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        methodDescription: input.paymentMethod === PaymentMethod.OTHER ? (input.methodDescription ?? null) : null,
        transactionReference: input.transactionReference ?? null,
        paymentDate: isoToDate(input.paymentDate),
        notes: input.notes ?? null,
        recordedByUserId: actor.userId,
      },
    });
    await recordAudit(
      { actor, action: AuditAction.PAYMENT_RECORDED, entityType: 'Payment', entityId: payment.id, metadata: { packageId: pkg.id, amount: money(input.amount), method: input.paymentMethod }, meta },
      tx,
    );
    const receipt = input.issueReceipt === false ? null : await issueReceiptInTx(tx, actor, payment.id, null, meta);
    return { paymentId: payment.id, receiptId: receipt?.id ?? null, receiptNumber: receipt?.receiptNumber ?? null, financial: await financialSummary(tx, pkg) };
  });
}

/**
 * Signed correction of a recorded payment (+ credits, − debits net paid). Never a
 * disguised refund: a negative adjustment cannot exceed the payment's own amount,
 * and it can't apply to a refunded payment (refunds have their own workflow).
 */
export async function adjustPayment(
  actor: AuthContext,
  paymentId: string,
  input: { amount: Decimal; adjustmentType: 'CORRECTION' | 'WAIVER' | 'OTHER'; reason: string },
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { adjustments: true, refund: true } });
    if (!payment) throw AppError.notFound('Payment not found');
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${payment.packageId}::uuid FOR UPDATE`;
    if (payment.refund) throw AppError.conflict('A refunded payment cannot be adjusted');
    if (input.adjustmentType === 'WAIVER' && input.amount.lt(0)) throw AppError.badRequest('A waiver must be a positive (credit) amount');
    const effective = payment.adjustments.reduce((acc, a) => acc.plus(a.amount), new Decimal(payment.amount)).plus(input.amount);
    if (effective.lt(0)) throw AppError.badRequest('An adjustment cannot reduce a payment below zero — use the refund workflow to return money');

    const adjustment = await tx.paymentAdjustment.create({
      data: { paymentId, packageId: payment.packageId, amount: input.amount, adjustmentType: input.adjustmentType, reason: input.reason, createdByUserId: actor.userId },
    });
    const pkg = await tx.package.findUniqueOrThrow({ where: { id: payment.packageId } });
    await recordAudit(
      { actor, action: AuditAction.PAYMENT_ADJUSTED, entityType: 'Payment', entityId: paymentId, reason: input.reason, metadata: { adjustmentId: adjustment.id, amount: money(input.amount), type: input.adjustmentType }, meta },
      tx,
    );
    return { adjustmentId: adjustment.id, financial: await financialSummary(tx, pkg) };
  });
}

/**
 * Full refund of one payment (V1). Allowed only for the enrollment's current/latest
 * package while it is PENDING or ACTIVE. Never touches units or attendance — entitlement
 * corrections are a separate, explicit package adjustment.
 */
export async function refundPayment(
  actor: AuthContext,
  paymentId: string,
  input: { amount: Decimal; reason: string; refundDate: string; refundReference?: string | undefined },
  meta: RequestMeta,
) {
  if (input.refundDate > schoolToday()) throw AppError.badRequest('Refund date cannot be in the future');
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { adjustments: true, refund: true } });
    if (!payment) throw AppError.notFound('Payment not found');
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${payment.packageId}::uuid FOR UPDATE`;
    if (payment.refund) throw new AppError(409, ErrorCode.ALREADY_REFUNDED, 'This payment has already been refunded');

    const pkg = await tx.package.findUniqueOrThrow({ where: { id: payment.packageId } });
    if (pkg.status !== PackageStatus.PENDING && pkg.status !== PackageStatus.ACTIVE) {
      throw new AppError(409, ErrorCode.REFUND_NOT_ALLOWED, `Refunds are only possible while the package is pending or active (it is ${pkg.status.toLowerCase()})`);
    }
    const latest = await tx.package.findFirst({ where: { enrollmentId: pkg.enrollmentId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (latest?.id !== pkg.id) throw new AppError(409, ErrorCode.REFUND_NOT_ALLOWED, 'Only payments of the current (latest) package can be refunded');

    const refundable = payment.adjustments.reduce((acc, a) => acc.plus(a.amount), new Decimal(payment.amount));
    if (!input.amount.eq(refundable)) {
      throw new AppError(422, ErrorCode.REFUND_NOT_ALLOWED, `V1 supports full refunds only: the refund must equal ${money(refundable)}`, { refundable: money(refundable) });
    }

    const refund = await tx.refund.create({
      data: {
        paymentId,
        packageId: pkg.id,
        amount: input.amount,
        reason: input.reason,
        refundDate: isoToDate(input.refundDate),
        refundReference: input.refundReference ?? null,
        createdByUserId: actor.userId,
      },
    });
    await recordAudit(
      { actor, action: AuditAction.PAYMENT_REFUNDED, entityType: 'Payment', entityId: paymentId, reason: input.reason, metadata: { refundId: refund.id, amount: money(input.amount), packageId: pkg.id }, meta },
      tx,
    );
    return { refundId: refund.id, financial: await financialSummary(tx, pkg) };
  });
}

export async function packagePayments(packageId: string) {
  const rows = await prisma.payment.findMany({ where: { packageId }, include: paymentInclude, orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }] });
  return paymentDtos(prisma, rows);
}
