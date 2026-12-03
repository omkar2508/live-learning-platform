import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import type { RateLimiters } from '../../middlewares/rate-limit.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './auth.controller.js';
import { changePasswordSchema, forgotPasswordSchema, loginSchema, resetPasswordSchema } from './auth.schemas.js';

export function authRoutes(limiters: RateLimiters) {
  const router = Router();
  router.use(limiters.auth);

  router.post('/login', limiters.login, validate({ body: loginSchema }), controller.login);
  // refresh/logout authenticate with the HttpOnly refresh cookie rather than a bearer token.
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', authenticate({ allowPendingPasswordChange: true }), controller.me);
  router.post(
    '/change-password',
    authenticate({ allowPendingPasswordChange: true }),
    validate({ body: changePasswordSchema }),
    controller.changePassword,
  );
  router.post('/forgot-password', limiters.forgotPassword, validate({ body: forgotPasswordSchema }), controller.forgotPassword);
  router.post('/reset-password', validate({ body: resetPasswordSchema }), controller.resetPassword);

  return router;
}
