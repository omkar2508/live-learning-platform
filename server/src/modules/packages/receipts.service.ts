import { ReceiptStatus, type Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, type PageQuery } from '../../common/pagination.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { Decimal, money } from '../../utils/money.js';
import { dateToIso, isoToDate } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { getSetting } from '../settings/settings.service.js';
import { studentCode } from '../students/student.mapper.js';
import { financialSummary } from './finance.service.js';
import { packageCode, schoolToday } from './package.rules.js';

/**
 * Receipt numbers are REC-YYYYMMDD-NNN (school-local issue date). The counter row for the
 * day is incremented with a single atomic UPSERT … RETURNING, so concurrent issuers get
 * distinct numbers; a number consumed by a rolled-back transaction is rolled back with it,
 * and a number once committed is never reused (voided receipts keep theirs).
 */
async function nextReceiptNumber(tx: TransactionClient, issueDate: string) {
  const rows = await tx.$queryRaw<{ last_number: number }[]>`
    INSERT INTO receipt_sequences (sequence_date, last_number, updated_at)
    VALUES (${issueDate}::date, 1, now())
    ON CONFLICT (sequence_date) DO UPDATE SET last_number = receipt_sequences.last_number + 1, updated_at = now()
    RETURNING last_number`;
  const n = rows[0]!.last_number;
  return `REC-${issueDate.replace(/-/g, '')}-${String(n).padStart(3, '0')}`;
}

export interface ReceiptSnapshot {
  receiptNumber: string;
  issueDate: string;
  business: { name: string; address?: string | null; phone?: string | null; email?: string | null; taxId?: string | null; receiptFooter?: string | null };
  student: { code: string; fullName: string; phone: string };
  skill: string;
  package: { code: string; unitsTotal: number; validityDays: number; startDate: string | null; expiryDate: string | null; amountDue: string };
  payment: { id: string; amount: string; paymentMethod: string; methodDescription: string | null; transactionReference: string | null; paymentDate: string; adjustments: { amount: string; type: string; reason: string }[] };
  balance: { netPaid: string; outstanding: string; state: string };
  currency: string;
  replacesReceiptNumber: string | null;
}

/**
 * Issues a receipt for one payment inside the caller's transaction. At most one ISSUED
 * receipt per payment (UNIQUE active_payment_id); a corrected receipt must reference the
 * VOIDED receipt it replaces.
 */
export async function issueReceiptInTx(tx: TransactionClient, actor: AuthContext, paymentId: string, replacesReceiptId: string | null, meta?: RequestMeta) {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      adjustments: { orderBy: { createdAt: 'asc' } },
      package: { include: { enrollment: { include: { skill: true, studentProfile: { include: { user: true } } } } } },
    },
  });
  if (!payment) throw AppError.notFound('Payment not found');
  await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;

  const active = await tx.receipt.findUnique({ where: { activePaymentId: paymentId } });
  if (active) throw new AppError(409, ErrorCode.RECEIPT_EXISTS, `Receipt ${active.receiptNumber} is already issued for this payment. Void it first to issue a corrected one.`, { receiptId: active.id });

  let replaces: { id: string; receiptNumber: string } | null = null;
  if (replacesReceiptId) {
    const old = await tx.receipt.findUnique({ where: { id: replacesReceiptId }, include: { replacedBy: { select: { id: true } } } });
    if (!old || old.paymentId !== paymentId) throw AppError.badRequest('The receipt being replaced must belong to this payment');
    if (old.status !== ReceiptStatus.VOIDED) throw AppError.badRequest('Only a voided receipt can be replaced');
    if (old.replacedBy) throw AppError.conflict('That receipt has already been replaced');
    replaces = { id: old.id, receiptNumber: old.receiptNumber };
  }

  const pkg = payment.package;
  const sp = pkg.enrollment.studentProfile;
  const issueDate = schoolToday();
  const receiptNumber = await nextReceiptNumber(tx, issueDate);
  const business = await getSetting('business-profile', tx);
  const fin = await financialSummary(tx, pkg);

  const snapshot: ReceiptSnapshot = {
    receiptNumber,
    issueDate,
    business,
    student: { code: studentCode(sp.id), fullName: sp.user.fullName, phone: sp.user.phone },
    skill: pkg.enrollment.skill.name,
    package: {
      code: packageCode(pkg.id),
      unitsTotal: pkg.unitsTotal,
      validityDays: pkg.validityDays,
      startDate: pkg.startDate ? dateToIso(pkg.startDate) : null,
      expiryDate: pkg.expiryDate ? dateToIso(pkg.expiryDate) : null,
      amountDue: money(pkg.amountDue),
    },
    payment: {
      id: payment.id,
      amount: money(payment.amount),
      paymentMethod: payment.paymentMethod,
      methodDescription: payment.methodDescription,
      transactionReference: payment.transactionReference,
      paymentDate: dateToIso(payment.paymentDate),
      adjustments: payment.adjustments.map((a) => ({ amount: money(a.amount), type: a.adjustmentType, reason: a.reason })),
    },
    balance: { netPaid: fin.netPaid, outstanding: fin.outstanding, state: fin.state },
    currency: pkg.currency,
    replacesReceiptNumber: replaces?.receiptNumber ?? null,
  };

  const receipt = await tx.receipt.create({
    data: {
      receiptNumber,
      paymentId,
      packageId: pkg.id,
      issueDate: isoToDate(issueDate),
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      studentNameSnapshot: sp.user.fullName,
      snapshot: snapshot as unknown as Prisma.InputJsonValue,
      replacesReceiptId: replaces?.id ?? null,
      activePaymentId: paymentId,
      createdByUserId: actor.userId,
    },
  });
  await recordAudit(
    { actor, action: AuditAction.RECEIPT_ISSUED, entityType: 'Receipt', entityId: receipt.id, metadata: { receiptNumber, paymentId, replaces: replaces?.receiptNumber ?? null }, meta },
    tx,
  );
  return receipt;
}

export async function issueReceipt(actor: AuthContext, paymentId: string, replacesReceiptId: string | null, meta: RequestMeta) {
  const receipt = await prisma.$transaction((tx) => issueReceiptInTx(tx, actor, paymentId, replacesReceiptId, meta));
  return getReceipt(receipt.id);
}

type ReceiptRow = Prisma.ReceiptGetPayload<object>;

function toReceiptDto(r: ReceiptRow, names: Map<string, string>) {
  const s = r.snapshot as unknown as ReceiptSnapshot;
  return {
    id: r.id,
    receiptNumber: r.receiptNumber,
    paymentId: r.paymentId,
    packageId: r.packageId,
    issueDate: dateToIso(r.issueDate),
    issuedAt: r.issuedAt,
    amount: money(r.amount),
    currency: s.currency,
    paymentMethod: r.paymentMethod,
    studentName: r.studentNameSnapshot,
    studentCode: s.student.code,
    skill: s.skill,
    status: r.status,
    voidedAt: r.voidedAt,
    voidReason: r.voidReason,
    voidedBy: r.voidedByUserId ? { userId: r.voidedByUserId, fullName: names.get(r.voidedByUserId) ?? 'Unknown' } : null,
    replacesReceiptId: r.replacesReceiptId,
    createdBy: { userId: r.createdByUserId, fullName: names.get(r.createdByUserId) ?? 'Unknown' },
    snapshot: s,
  };
}

export async function listReceipts(query: PageQuery & { status?: ReceiptStatus; from?: string; to?: string; search?: string; paymentId?: string; packageId?: string }) {
  const where: Prisma.ReceiptWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.paymentId ? { paymentId: query.paymentId } : {}),
    ...(query.packageId ? { packageId: query.packageId } : {}),
    ...(query.from || query.to ? { issueDate: { ...(query.from ? { gte: isoToDate(query.from) } : {}), ...(query.to ? { lte: isoToDate(query.to) } : {}) } } : {}),
    ...(query.search
      ? { OR: [{ receiptNumber: { contains: query.search, mode: 'insensitive' } }, { studentNameSnapshot: { contains: query.search, mode: 'insensitive' } }] }
      : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.receipt.count({ where }),
    prisma.receipt.findMany({ where, orderBy: [{ issuedAt: 'desc' }], ...pageArgs(query) }),
  ]);
  const names = await userNames(prisma, rows.flatMap((r) => [r.createdByUserId, r.voidedByUserId]));
  return { data: rows.map((r) => toReceiptDto(r, names)), meta: pageMeta(query, total) };
}

export async function getReceipt(id: string) {
  const r = await prisma.receipt.findUnique({ where: { id } });
  if (!r) throw AppError.notFound('Receipt not found');
  const names = await userNames(prisma, [r.createdByUserId, r.voidedByUserId]);
  return toReceiptDto(r, names);
}

/** ISSUED → VOIDED (the only allowed change; enforced by a DB trigger too). The number is never reused. */
export async function voidReceipt(actor: AuthContext, id: string, reason: string, meta: RequestMeta) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM receipts WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await tx.receipt.findUnique({ where: { id } });
    if (!r) throw AppError.notFound('Receipt not found');
    if (r.status !== ReceiptStatus.ISSUED) throw AppError.conflict('This receipt is already void');
    await tx.receipt.update({ where: { id }, data: { status: ReceiptStatus.VOIDED, voidedAt: new Date(), voidReason: reason, voidedByUserId: actor.userId, activePaymentId: null } });
    await recordAudit({ actor, action: AuditAction.RECEIPT_VOIDED, entityType: 'Receipt', entityId: id, reason, metadata: { receiptNumber: r.receiptNumber, paymentId: r.paymentId }, meta }, tx);
  });
  return getReceipt(id);
}

const METHOD_LABELS: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', BANK_TRANSFER: 'Bank transfer', OTHER: 'Other' };

/** Renders the stored snapshot (never live data) to a PDF. Voided receipts are watermarked. */
export async function receiptPdf(id: string): Promise<{ filename: string; buffer: Buffer }> {
  const r = await prisma.receipt.findUnique({ where: { id } });
  if (!r) throw AppError.notFound('Receipt not found');
  const s = r.snapshot as unknown as ReceiptSnapshot;
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Receipt ${s.receiptNumber}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  // Built-in PDF fonts can't render "₹", so amounts use the ISO code.
  const amt = (v: string) => `${s.currency} ${new Decimal(v).toFixed(2)}`;

  doc.fontSize(18).font('Helvetica-Bold').text(s.business.name);
  doc.fontSize(9).font('Helvetica');
  for (const line of [s.business.address, s.business.phone, s.business.email, s.business.taxId ? `Tax ID: ${s.business.taxId}` : null]) if (line) doc.text(line);
  doc.moveDown();
  doc.fontSize(14).font('Helvetica-Bold').text('PAYMENT RECEIPT', { align: 'right' });
  doc.fontSize(10).font('Helvetica').text(`Receipt No: ${s.receiptNumber}`, { align: 'right' }).text(`Issue date: ${s.issueDate}`, { align: 'right' });
  if (s.replacesReceiptNumber) doc.text(`Replaces receipt ${s.replacesReceiptNumber}`, { align: 'right' });
  doc.moveDown(1.5);

  const row = (label: string, value: string) => {
    const y = doc.y;
    doc.font('Helvetica-Bold').text(label, 50, y, { width: 170 });
    doc.font('Helvetica').text(value, 230, y, { width: 315 });
    doc.moveDown(0.3);
    doc.x = 50; // reset the cursor to the left margin after the value column
  };
  doc.fontSize(11).font('Helvetica-Bold').text('Received from', 50);
  doc.fontSize(10);
  row('Student', `${s.student.fullName} (${s.student.code})`);
  row('Phone', s.student.phone);
  row('Skill', s.skill);
  doc.moveDown();
  doc.fontSize(11).font('Helvetica-Bold').text('Package', 50);
  doc.fontSize(10);
  row('Package', s.package.code);
  row('Units / validity', `${s.package.unitsTotal} units, ${s.package.validityDays} days`);
  if (s.package.startDate) row('Valid', `${s.package.startDate} to ${s.package.expiryDate}`);
  row('Package amount', amt(s.package.amountDue));
  doc.moveDown();
  doc.fontSize(11).font('Helvetica-Bold').text('Payment', 50);
  doc.fontSize(10);
  row('Amount received', amt(s.payment.amount));
  row('Method', s.payment.paymentMethod === 'OTHER' && s.payment.methodDescription ? `Other (${s.payment.methodDescription})` : (METHOD_LABELS[s.payment.paymentMethod] ?? s.payment.paymentMethod));
  if (s.payment.transactionReference) row('Reference', s.payment.transactionReference);
  row('Payment date', s.payment.paymentDate);
  for (const a of s.payment.adjustments) row(`Adjustment (${a.type.toLowerCase()})`, `${amt(a.amount)} - ${a.reason}`);
  doc.moveDown();
  row('Total paid to date', amt(s.balance.netPaid));
  row('Balance outstanding', amt(Decimal.max(new Decimal(s.balance.outstanding), 0).toFixed(2)));
  doc.moveDown(2);
  const full = { align: 'center' as const, width: 495 };
  if (s.business.receiptFooter) doc.fontSize(9).font('Helvetica-Oblique').text(s.business.receiptFooter, 50, doc.y, full);
  doc.fontSize(8).font('Helvetica').text('This is a computer-generated receipt.', 50, doc.y, full);

  if (r.status === ReceiptStatus.VOIDED) {
    doc.save().rotate(-30, { origin: [300, 420] }).fontSize(90).fillColor('#cc0000', 0.25).text('VOID', 120, 380).restore();
    doc.fillColor('#cc0000', 1).fontSize(10).text(`Voided: ${r.voidReason ?? ''}`, 50, 760);
  }
  doc.end();
  return { filename: `${s.receiptNumber}.pdf`, buffer: await done };
}
