import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { expirePackages } from '../src/modules/packages/packages.service.js';
import { api, arrangeClassroom, createAndLogin, istDate, ledgerBalance, teacherProfileIdOf } from './helpers.js';

const today = () => istDate(0);

async function pendingPackage(amountDue = '4000') {
  const room = await arrangeClassroom();
  const student = await room.addStudent();
  const res = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: student.enrollment.id, amountDue });
  expect(res.status).toBe(201);
  return { ...room, student, pkg: res.body.data };
}

const pay = (auth: Record<string, string>, packageId: string, amount: string, extra: Record<string, unknown> = {}) =>
  api().post('/api/v1/payments').set(auth).send({ packageId, amount, paymentMethod: 'UPI', paymentDate: today(), ...extra });

describe('packages', () => {
  it('creates a PENDING package with the default 8 units / 28 days and a policy snapshot, without granting units', async () => {
    const { pkg } = await pendingPackage();
    expect(pkg).toMatchObject({ status: 'PENDING', unitsTotal: 8, validityDays: 28, unitsRemaining: 0, amountDue: '4000.00', startDate: null, expiryDate: null });
    expect(pkg.policySnapshot.unitsByDuration).toEqual({ '60': 1, '120': 2 });
    expect(pkg.financial.state).toBe('UNPAID');
    expect(await prisma.unitLedgerEntry.count({ where: { packageId: pkg.id } })).toBe(0);
  });

  it('allows only one open (pending/active) package per enrollment', async () => {
    const { admin, student } = await pendingPackage();
    const res = await api().post('/api/v1/packages').set(admin.auth).send({ enrollmentId: student.enrollment.id, amountDue: '100' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OPEN_PACKAGE_EXISTS');
  });

  it('rejects packages for inactive enrollments', async () => {
    const room = await arrangeClassroom();
    const student = await room.addStudent();
    await prisma.enrollment.update({ where: { id: student.enrollment.id }, data: { status: 'INACTIVE' } });
    const res = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: student.enrollment.id, amountDue: '100' });
    expect(res.status).toBe(409);
  });

  it('uses the configured defaults and snapshots them: later setting changes do not alter existing packages', async () => {
    const room = await arrangeClassroom();
    const a = await room.addStudent();
    const b = await room.addStudent();
    const noReason = await api().patch('/api/v1/settings/package-policy').set(room.admin.auth).send({ value: { defaultUnits: 10 } });
    expect(noReason.status).toBe(400);
    const changed = await api().patch('/api/v1/settings/package-policy').set(room.admin.auth).send({ value: { defaultUnits: 12, defaultValidityDays: 30, unitsByDuration: { '60': 2, '120': 3 } }, reason: 'New pricing' });
    expect(changed.status).toBe(200);
    const first = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: a.enrollment.id, amountDue: '100' });
    expect(first.body.data).toMatchObject({ unitsTotal: 12, validityDays: 30 });
    await api().patch('/api/v1/settings/package-policy').set(room.admin.auth).send({ value: { defaultUnits: 8, unitsByDuration: { '60': 1, '120': 2 } }, reason: 'Back' });
    const second = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: b.enrollment.id, amountDue: '100' });
    expect(second.body.data.unitsTotal).toBe(8);
    const reread = await api().get(`/api/v1/packages/${first.body.data.id}`).set(room.admin.auth);
    expect(reread.body.data.policySnapshot.unitsByDuration).toEqual({ '60': 2, '120': 3 });
    expect(await prisma.auditLog.count({ where: { action: 'setting.changed' } })).toBe(2);
  });

  it('rejects custom units when the policy disallows them', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    await api().patch('/api/v1/settings/package-policy').set(room.admin.auth).send({ value: { allowCustomUnits: false }, reason: 'Standard packages only' });
    const res = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: s.enrollment.id, amountDue: '100', unitsTotal: 5 });
    expect(res.status).toBe(400);
  });

  it('activation requires a reason unless fully paid, sets an inclusive window and writes exactly one GRANT', async () => {
    const { admin, pkg } = await pendingPackage();
    const noReason = await api().post(`/api/v1/packages/${pkg.id}/activate`).set(admin.auth).send({});
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toMatch(/unpaid/);

    expect((await pay(admin.auth, pkg.id, '4000')).status).toBe(201);
    const res = await api().post(`/api/v1/packages/${pkg.id}/activate`).set(admin.auth).send({ startDate: today() });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ACTIVE', startDate: today(), expiryDate: istDate(27), unitsRemaining: 8 });
    expect(res.body.data.financial.state).toBe('PAID');
    const grants = await prisma.unitLedgerEntry.findMany({ where: { packageId: pkg.id } });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ entryType: 'GRANT', unitsDelta: 8, idempotencyKey: `grant:${pkg.id}` });

    const again = await api().post(`/api/v1/packages/${pkg.id}/activate`).set(admin.auth).send({ reason: 'again' });
    expect(again.status).toBe(409);
    expect(await prisma.unitLedgerEntry.count({ where: { packageId: pkg.id } })).toBe(1);
  });

  it('activating an unpaid package with a reason keeps the outstanding balance', async () => {
    const { admin, pkg } = await pendingPackage();
    const res = await api().post(`/api/v1/packages/${pkg.id}/activate`).set(admin.auth).send({ reason: 'Parent pays on Friday' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ activationReason: 'Parent pays on Friday' });
    expect(res.body.data.financial).toMatchObject({ state: 'UNPAID', outstanding: '4000.00' });
  });

  it('only pending packages can be edited', async () => {
    const { admin, pkg } = await pendingPackage();
    const ok = await api().patch(`/api/v1/packages/${pkg.id}`).set(admin.auth).send({ amountDue: '3500.50', unitsTotal: 10 });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ amountDue: '3500.50', unitsTotal: 10 });
    await api().post(`/api/v1/packages/${pkg.id}/activate`).set(admin.auth).send({ reason: 'trial' });
    const late = await api().patch(`/api/v1/packages/${pkg.id}`).set(admin.auth).send({ amountDue: '1' });
    expect(late.status).toBe(409);
    expect(await ledgerBalance(pkg.id)).toBe(10);
  });

  it('extends expiry only with a reason and keeps an immutable history; an expired package can be reopened', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id, { startDate: istDate(-27) }); // expires today
    const noReason = await api().post(`/api/v1/packages/${pkg.id}/extend`).set(room.admin.auth).send({ days: 7 });
    expect(noReason.status).toBe(400);

    await prisma.package.update({ where: { id: pkg.id }, data: { expiryDate: new Date(`${istDate(-1)}T00:00:00Z`) } });
    expect(await expirePackages()).toBe(1);
    expect(await expirePackages()).toBe(0);
    const expired = await prisma.package.findUniqueOrThrow({ where: { id: pkg.id } });
    expect(expired).toMatchObject({ status: 'EXPIRED', openEnrollmentId: null });

    const res = await api().post(`/api/v1/packages/${pkg.id}/extend`).set(room.admin.auth).send({ days: 7, reason: 'Teacher was on leave' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ACTIVE', expiryDate: istDate(6), unitsRemaining: 8 });
    const detail = await api().get(`/api/v1/packages/${pkg.id}`).set(room.admin.auth);
    expect(detail.body.data.expiryHistory[0]).toMatchObject({ previousExpiryDate: istDate(-1), newExpiryDate: istDate(6), daysExtended: 7, reason: 'Teacher was on leave' });
    await expect(prisma.packageExpiryChange.updateMany({ where: { packageId: pkg.id }, data: { reason: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(prisma.packageExpiryChange.deleteMany({ where: { packageId: pkg.id } })).rejects.toThrow(/append-only/);
  });

  it('adjusts units with a reason, never below zero, completing the package at zero', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id);
    const tooMuch = await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -9, reason: 'Oops' });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_UNITS');
    const plus = await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: 2, reason: 'Goodwill' });
    expect(plus.body.data.unitsRemaining).toBe(10);
    const zero = await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -10, reason: 'Used offline' });
    expect(zero.body.data).toMatchObject({ status: 'COMPLETED', unitsRemaining: 0 });
    const ledger = await api().get(`/api/v1/packages/${pkg.id}/ledger`).set(room.admin.auth);
    expect(ledger.body.data.map((e: { entryType: string; balanceAfter: number }) => [e.entryType, e.balanceAfter])).toEqual([
      ['GRANT', 8],
      ['ADJUSTMENT', 10],
      ['ADJUSTMENT', 0],
    ]);
  });

  it('the ledger is append-only and can never go negative, even with direct SQL', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id);
    await expect(prisma.unitLedgerEntry.updateMany({ where: { packageId: pkg.id }, data: { unitsDelta: 100 } })).rejects.toThrow(/append-only/);
    await expect(prisma.unitLedgerEntry.deleteMany({ where: { packageId: pkg.id } })).rejects.toThrow(/append-only/);
    await expect(
      prisma.unitLedgerEntry.create({ data: { packageId: pkg.id, entryType: 'ADJUSTMENT', unitsDelta: -9, reason: 'x', idempotencyKey: 'adjustment:direct' } }),
    ).rejects.toThrow(/negative/);
    await expect(
      prisma.unitLedgerEntry.create({ data: { packageId: pkg.id, entryType: 'GRANT', unitsDelta: 8, reason: 'dup', idempotencyKey: `grant:${pkg.id}` } }),
    ).rejects.toThrow();
    expect(await ledgerBalance(pkg.id)).toBe(8);
  });

  it('cancels a package with a reason, freeing the open slot', async () => {
    const { admin, pkg, student } = await pendingPackage();
    expect((await api().post(`/api/v1/packages/${pkg.id}/cancel`).set(admin.auth).send({})).status).toBe(400);
    const res = await api().post(`/api/v1/packages/${pkg.id}/cancel`).set(admin.auth).send({ reason: 'Changed plan' });
    expect(res.body.data.status).toBe('CANCELLED');
    const next = await api().post('/api/v1/packages').set(admin.auth).send({ enrollmentId: student.enrollment.id, amountDue: '100' });
    expect(next.status).toBe(201);
  });

  it('lists packages with filters and a summary', async () => {
    const room = await arrangeClassroom();
    const a = await room.addStudent('Asha Iyer');
    const b = await room.addStudent('Bina Rao');
    await room.activePackage(a.enrollment.id, { startDate: istDate(-25) });
    await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: b.enrollment.id, amountDue: '1000' });
    const expiring = await api().get('/api/v1/packages?expiringWithinDays=7').set(room.admin.auth);
    expect(expiring.body.data.map((p: { student: { fullName: string } }) => p.student.fullName)).toEqual(['Asha Iyer']);
    const search = await api().get('/api/v1/packages?search=bina').set(room.admin.auth);
    expect(search.body.data).toHaveLength(1);
    const summary = await api().get('/api/v1/packages/summary').set(room.admin.auth);
    expect(summary.body.data).toMatchObject({ byStatus: { ACTIVE: 1, PENDING: 1 }, expiringWithin7Days: 1, totalOutstandingOnOpenPackages: '5000.00' });
  });
});

describe('payments, adjustments and refunds', () => {
  it('derives UNPAID → PARTIALLY_PAID → PAID → OVERPAID from immutable payments', async () => {
    const { admin, pkg } = await pendingPackage('1000');
    const p1 = await pay(admin.auth, pkg.id, '400.50');
    expect(p1.status).toBe(201);
    expect(p1.body.data.financial).toMatchObject({ state: 'PARTIALLY_PAID', netPaid: '400.50', outstanding: '599.50' });
    const p2 = await pay(admin.auth, pkg.id, '599.50', { paymentMethod: 'CASH' });
    expect(p2.body.data.financial.state).toBe('PAID');
    const p3 = await pay(admin.auth, pkg.id, '10', { paymentMethod: 'OTHER', methodDescription: 'Cheque' });
    expect(p3.body.data.financial).toMatchObject({ state: 'OVERPAID', outstanding: '-10.00' });
    await expect(prisma.payment.updateMany({ where: { packageId: pkg.id }, data: { amount: 1 } })).rejects.toThrow(/append-only/);
    await expect(prisma.payment.deleteMany({ where: { packageId: pkg.id } })).rejects.toThrow(/append-only/);
    const list = await api().get(`/api/v1/payments?packageId=${pkg.id}`).set(admin.auth);
    expect(list.body.meta).toMatchObject({ total: 3, totalAmount: '1010.00', totalsByMethod: { UPI: '400.50', CASH: '599.50', OTHER: '10.00' } });
  });

  it('validates payments: positive, at most 2 decimals, not in the future, OTHER needs a description', async () => {
    const { admin, pkg } = await pendingPackage();
    for (const body of [{ amount: '0' }, { amount: '-5' }, { amount: '10.123' }, { paymentDate: istDate(1) }, { paymentMethod: 'OTHER' }]) {
      const res = await pay(admin.auth, pkg.id, '100', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('adjusts a payment with a signed amount and a reason', async () => {
    const { admin, pkg } = await pendingPackage('1000');
    const p = await pay(admin.auth, pkg.id, '1000');
    const down = await api().post(`/api/v1/payments/${p.body.data.paymentId}/adjustments`).set(admin.auth).send({ amount: '-200', adjustmentType: 'CORRECTION', reason: 'Entered wrong amount' });
    expect(down.status).toBe(201);
    expect(down.body.data.financial).toMatchObject({ state: 'PARTIALLY_PAID', netPaid: '800.00' });
    const noReason = await api().post(`/api/v1/payments/${p.body.data.paymentId}/adjustments`).set(admin.auth).send({ amount: '-1', adjustmentType: 'CORRECTION' });
    expect(noReason.status).toBe(400);
    const belowZero = await api().post(`/api/v1/payments/${p.body.data.paymentId}/adjustments`).set(admin.auth).send({ amount: '-900', adjustmentType: 'CORRECTION', reason: 'Too much' });
    expect(belowZero.status).toBe(400);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'payment.adjusted', entityId: p.body.data.paymentId } });
    expect(audit).toMatchObject({ reason: 'Entered wrong amount', actorUserId: admin.user.id });
    await expect(prisma.paymentAdjustment.updateMany({ data: { amount: 1 } })).rejects.toThrow(/append-only/);
  });

  it('refunds only in full, once, and never restores or removes units', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id, { amountDue: '1000' });
    const p = await pay(room.admin.auth, pkg.id, '1000');
    const paymentId = p.body.data.paymentId;
    const partial = await api().post(`/api/v1/payments/${paymentId}/refunds`).set(room.admin.auth).send({ amount: '500', reason: 'Half', refundDate: today() });
    expect(partial.status).toBe(422);
    const tooMuch = await api().post(`/api/v1/payments/${paymentId}/refunds`).set(room.admin.auth).send({ amount: '1000.01', reason: 'More than paid', refundDate: today() });
    expect(tooMuch.status).toBe(422);
    const full = await api().post(`/api/v1/payments/${paymentId}/refunds`).set(room.admin.auth).send({ amount: '1000', reason: 'Moving abroad', refundDate: today(), refundReference: 'UTR123' });
    expect(full.status).toBe(201);
    expect(full.body.data.financial).toMatchObject({ state: 'UNPAID', totalRefunded: '1000.00' });
    const dup = await api().post(`/api/v1/payments/${paymentId}/refunds`).set(room.admin.auth).send({ amount: '1000', reason: 'Again', refundDate: today() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_REFUNDED');
    expect(await ledgerBalance(pkg.id)).toBe(8);
    await expect(prisma.refund.deleteMany({})).rejects.toThrow(/append-only/);
  });

  it('refuses refunds on completed packages', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id, { amountDue: '1000' });
    const p = await pay(room.admin.auth, pkg.id, '1000');
    await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -8, reason: 'All used' });
    const res = await api().post(`/api/v1/payments/${p.body.data.paymentId}/refunds`).set(room.admin.auth).send({ amount: '1000', reason: 'Late', refundDate: today() });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('REFUND_NOT_ALLOWED');
  });
});

describe('receipts', () => {
  it('issues a receipt per payment with sequential REC-YYYYMMDD-NNN numbers and a stored snapshot', async () => {
    const { admin, pkg, student } = await pendingPackage('1000');
    const p1 = await pay(admin.auth, pkg.id, '300', { transactionReference: 'UPI-1' });
    const p2 = await pay(admin.auth, pkg.id, '200');
    const prefix = `REC-${today().replace(/-/g, '')}-`;
    expect(p1.body.data.receiptNumber).toBe(`${prefix}001`);
    expect(p2.body.data.receiptNumber).toBe(`${prefix}002`);
    const receipt = await api().get(`/api/v1/receipts/${p1.body.data.receiptId}`).set(admin.auth);
    expect(receipt.body.data).toMatchObject({ status: 'ISSUED', amount: '300.00', paymentMethod: 'UPI' });
    expect(receipt.body.data.snapshot).toMatchObject({ payment: { transactionReference: 'UPI-1' }, package: { unitsTotal: 8 }, balance: { netPaid: '300.00', outstanding: '700.00' } });

    // The snapshot never changes when live data changes.
    await prisma.user.update({ where: { id: student.user.id }, data: { fullName: 'Renamed Student' } });
    const again = await api().get(`/api/v1/receipts/${p1.body.data.receiptId}`).set(admin.auth);
    expect(again.body.data.studentName).not.toBe('Renamed Student');
    expect(again.body.data.snapshot.student.fullName).not.toBe('Renamed Student');

    const pdf = await api().get(`/api/v1/receipts/${p1.body.data.receiptId}/pdf`).set(admin.auth).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('keeps receipt numbers unique under concurrent requests', async () => {
    const { admin, pkg } = await pendingPackage('100000');
    const results = await Promise.all(Array.from({ length: 12 }, () => pay(admin.auth, pkg.id, '10')));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results.map((r) => r.body.data.receiptNumber as string);
    expect(new Set(numbers).size).toBe(12);
    const seq = numbers.map((n) => Number(n.slice(-3))).sort((x, y) => x - y);
    expect(seq).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it('voids a receipt (number never reused) and issues a corrected replacement', async () => {
    const { admin, pkg } = await pendingPackage('1000');
    const p = await pay(admin.auth, pkg.id, '500');
    const { paymentId, receiptId, receiptNumber } = p.body.data;
    const dup = await api().post(`/api/v1/payments/${paymentId}/receipt`).set(admin.auth).send({});
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RECEIPT_EXISTS');

    expect((await api().post(`/api/v1/receipts/${receiptId}/void`).set(admin.auth).send({})).status).toBe(400);
    const voided = await api().post(`/api/v1/receipts/${receiptId}/void`).set(admin.auth).send({ reason: 'Wrong student name' });
    expect(voided.body.data).toMatchObject({ status: 'VOIDED', voidReason: 'Wrong student name' });
    const reissued = await api().post(`/api/v1/payments/${paymentId}/receipt`).set(admin.auth).send({ replacesReceiptId: receiptId });
    expect(reissued.status).toBe(201);
    expect(reissued.body.data.receiptNumber).not.toBe(receiptNumber);
    expect(reissued.body.data.snapshot.replacesReceiptNumber).toBe(receiptNumber);
    expect((await api().post(`/api/v1/receipts/${receiptId}/void`).set(admin.auth).send({ reason: 'again' })).status).toBe(409);

    await expect(prisma.receipt.deleteMany({})).rejects.toThrow();
    await expect(prisma.receipt.update({ where: { id: receiptId }, data: { status: 'ISSUED' } })).rejects.toThrow();
    await expect(prisma.receipt.update({ where: { id: reissued.body.data.id }, data: { amount: 1 } })).rejects.toThrow();
  });
});

describe('package and finance access', () => {
  it('only Admin manages packages, payments, receipts and settings', async () => {
    const { pkg } = await pendingPackage();
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const student = await createAndLogin({ roles: ['STUDENT'] });
    for (const who of [main, student]) {
      for (const url of ['/api/v1/packages', `/api/v1/packages/${pkg.id}`, '/api/v1/payments', '/api/v1/receipts', '/api/v1/settings/package-policy']) {
        expect((await api().get(url).set(who.auth)).status, url).toBe(403);
      }
      expect((await pay(who.auth, pkg.id, '10')).status).toBe(403);
    }
  });

  it('students see only their own entitlement (units, status, expiry) — never money', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const other = await room.addStudent();
    await room.activePackage(s.enrollment.id);
    const own = await api().get(`/api/v1/enrollments/${s.enrollment.id}/packages`).set(s.auth);
    expect(own.status).toBe(200);
    expect(own.body.data[0]).toMatchObject({ status: 'ACTIVE', unitsRemaining: 8, expiryDate: istDate(24) });
    for (const field of ['amountDue', 'financial', 'student', 'notes', 'activationReason']) expect(own.body.data[0]).not.toHaveProperty(field);
    expect((await api().get(`/api/v1/enrollments/${s.enrollment.id}/packages`).set(other.auth)).status).toBe(403);
  });

  it('Main Teachers see units and expiry; assigned Sub-Teachers get minimal eligibility info only', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    await room.activePackage(s.enrollment.id);
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const m = await api().get(`/api/v1/enrollments/${s.enrollment.id}/packages`).set(main.auth);
    expect(m.body.data[0]).toMatchObject({ unitsRemaining: 8, expiryDate: istDate(24) });
    expect(m.body.data[0]).not.toHaveProperty('amountDue');

    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    expect((await api().get(`/api/v1/enrollments/${s.enrollment.id}/packages`).set(sub.auth)).status).toBe(403);
    await prisma.teacherAssignment.create({
      data: { enrollmentId: s.enrollment.id, teacherProfileId: await teacherProfileIdOf(sub.user.id), assignedByUserId: room.admin.user.id, openEnrollmentId: s.enrollment.id },
    });
    const view = await api().get(`/api/v1/enrollments/${s.enrollment.id}/packages`).set(sub.auth);
    expect(view.status).toBe(200);
    expect(Object.keys(view.body.data[0]).sort()).toEqual(['code', 'expiryDate', 'id', 'status', 'unitsRemaining']);
  });
});
