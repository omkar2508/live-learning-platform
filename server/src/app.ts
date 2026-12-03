import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './database/prisma.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { createRateLimiters } from './middlewares/rate-limit.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { batchMembershipsRoutes, batchesRoutes } from './modules/batches/batches.routes.js';
import { demoBookingsRoutes, demoSlotsRoutes } from './modules/demos/demos.routes.js';
import { leadSourcesRoutes, leadsRoutes } from './modules/leads/leads.routes.js';
import { batchSchedulesRoutes, classSessionsRoutes } from './modules/scheduling/scheduling.routes.js';
import { packagesRoutes, paymentsRoutes, receiptsRoutes } from './modules/packages/packages.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { attendanceRoutes } from './modules/attendance/attendance.routes.js';
import { enrollmentsRoutes } from './modules/enrollments/enrollments.routes.js';
import { profilesRoutes } from './modules/profiles/profiles.routes.js';
import { skillsRoutes } from './modules/skills/skills.routes.js';
import { studentsRoutes } from './modules/students/students.routes.js';
import { teachersRoutes } from './modules/teachers/teachers.routes.js';
import { usersRoutes } from './modules/users/users.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = Router();
  api.get('/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ data: { status: 'ok' } });
  });
  api.use('/auth', authRoutes(createRateLimiters()));
  api.use('/users', usersRoutes());
  api.use('/profiles', profilesRoutes());
  api.use('/skills', skillsRoutes());
  api.use('/students', studentsRoutes());
  api.use('/enrollments', enrollmentsRoutes());
  api.use('/teachers', teachersRoutes());
  api.use('/lead-sources', leadSourcesRoutes());
  api.use('/leads', leadsRoutes());
  api.use('/demo-slots', demoSlotsRoutes());
  api.use('/demo-bookings', demoBookingsRoutes());
  api.use('/batches', batchesRoutes());
  api.use('/batch-memberships', batchMembershipsRoutes());
  api.use('/batch-schedules', batchSchedulesRoutes());
  api.use('/class-sessions', classSessionsRoutes());
  api.use('/settings', settingsRoutes());
  api.use('/packages', packagesRoutes());
  api.use('/payments', paymentsRoutes());
  api.use('/receipts', receiptsRoutes());
  api.use('/attendance', attendanceRoutes());

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
