import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { Permission } from '../../common/rbac/permissions.js';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import { reasonSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { getSetting, SETTING_KEYS, settingSchema, updateSetting, type SettingKey } from './settings.service.js';

const keyParam = z.object({ key: z.enum(SETTING_KEYS as [SettingKey, ...SettingKey[]]) });

/**
 * Admin-only business settings: package-policy, attendance-policy, business-profile.
 * Every change requires a reason and is audited with before/after values.
 */
export function settingsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.SETTINGS_MANAGE));

  router.get('/:key', async (req: Request, res: Response) => {
    const { key } = keyParam.parse(req.params);
    res.json({ data: await getSetting(key) });
  });

  router.patch('/:key', async (req: Request, res: Response) => {
    const { key } = keyParam.parse(req.params);
    const body = z.object({ value: z.record(z.string(), z.unknown()), reason: reasonSchema }).parse(req.body);
    const partial = (settingSchema(key) as unknown as z.ZodObject).partial().safeParse(body.value);
    if (!partial.success) throw AppError.badRequest('Invalid setting value', partial.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    res.json({ data: await updateSetting(requireAuth(req), key, partial.data as never, body.reason, requestMeta(req)) });
  });

  return router;
}
