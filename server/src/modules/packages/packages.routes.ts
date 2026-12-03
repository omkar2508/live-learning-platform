import { Router, type Request, type Response } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as finance from './finance.service.js';
import * as packages from './packages.service.js';
import * as receipts from './receipts.service.js';
import {
  activatePackageSchema,
  adjustPaymentSchema,
  adjustUnitsSchema,
  cancelPackageSchema,
  createPackageSchema,
  extendPackageSchema,
  issueReceiptSchema,
  listPackagesQuerySchema,
  listPaymentsQuerySchema,
  listReceiptsQuerySchema,
  recordPaymentSchema,
  refundPaymentSchema,
  updatePackageSchema,
  voidReceiptSchema,
} from './packages.schemas.js';

type IdReq = Request<{ id: string }>;
// The validate() middleware has already replaced query/body with parsed output.
const q = <T>(req: Request) => req.query as unknown as T;

/** Packages: Admin-only management. Students/teachers read entitlements via /enrollments/:id/packages. */
export function packagesRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.PACKAGES_MANAGE));
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listPackagesQuerySchema }), async (req, res) => {
    res.json(await packages.listPackages(q(req)));
  });
  router.get('/summary', async (_req, res) => {
    res.json({ data: await packages.packageSummary() });
  });
  router.post('/', validate({ body: createPackageSchema }), async (req, res) => {
    res.status(201).json({ data: await packages.createPackage(requireAuth(req), req.body, requestMeta(req)) });
  });
  router.get('/:id', id, async (req: IdReq, res: Response) => {
    res.json({ data: await packages.getPackage(req.params.id) });
  });
  router.patch('/:id', validate({ params: uuidParamSchema, body: updatePackageSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await packages.updatePackage(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.post('/:id/activate', validate({ params: uuidParamSchema, body: activatePackageSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await packages.activatePackage(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.post('/:id/cancel', validate({ params: uuidParamSchema, body: cancelPackageSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await packages.cancelPackage(requireAuth(req), req.params.id, req.body.reason, requestMeta(req)) });
  });
  router.post('/:id/extend', validate({ params: uuidParamSchema, body: extendPackageSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await packages.changeExpiry(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.post('/:id/adjust-units', validate({ params: uuidParamSchema, body: adjustUnitsSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await packages.adjustUnits(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.get('/:id/ledger', id, async (req: IdReq, res: Response) => {
    res.json({ data: await packages.packageLedger(req.params.id) });
  });
  router.get('/:id/payments', id, async (req: IdReq, res: Response) => {
    res.json({ data: await finance.packagePayments(req.params.id) });
  });
  return router;
}

/** Payments, adjustments and refunds: Admin-only (finance:manage). Records are immutable. */
export function paymentsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.FINANCE_MANAGE));
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listPaymentsQuerySchema }), async (req, res) => {
    res.json(await finance.listPayments(q(req)));
  });
  router.post('/', validate({ body: recordPaymentSchema }), async (req, res) => {
    res.status(201).json({ data: await finance.recordPayment(requireAuth(req), req.body, requestMeta(req)) });
  });
  router.get('/:id', id, async (req: IdReq, res: Response) => {
    res.json({ data: await finance.getPayment(req.params.id) });
  });
  router.post('/:id/adjustments', validate({ params: uuidParamSchema, body: adjustPaymentSchema }), async (req: IdReq, res: Response) => {
    res.status(201).json({ data: await finance.adjustPayment(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.post('/:id/refunds', validate({ params: uuidParamSchema, body: refundPaymentSchema }), async (req: IdReq, res: Response) => {
    res.status(201).json({ data: await finance.refundPayment(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  router.post('/:id/receipt', validate({ params: uuidParamSchema, body: issueReceiptSchema }), async (req: IdReq, res: Response) => {
    res.status(201).json({ data: await receipts.issueReceipt(requireAuth(req), req.params.id, req.body.replacesReceiptId ?? null, requestMeta(req)) });
  });
  return router;
}

export function receiptsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.FINANCE_MANAGE));
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listReceiptsQuerySchema }), async (req, res) => {
    res.json(await receipts.listReceipts(q(req)));
  });
  router.get('/:id', id, async (req: IdReq, res: Response) => {
    res.json({ data: await receipts.getReceipt(req.params.id) });
  });
  router.get('/:id/pdf', id, async (req: IdReq, res: Response) => {
    const { filename, buffer } = await receipts.receiptPdf(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  });
  router.post('/:id/void', validate({ params: uuidParamSchema, body: voidReceiptSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await receipts.voidReceipt(requireAuth(req), req.params.id, req.body.reason, requestMeta(req)) });
  });
  return router;
}
