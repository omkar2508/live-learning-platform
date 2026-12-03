import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError, ErrorCode } from '../common/errors.js';
import { logger } from '../config/logger.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`Route ${req.method} ${req.path} not found`));
};

function send(res: Parameters<ErrorRequestHandler>[2], status: number, code: string, message: string, details?: unknown) {
  res.status(status).json({ error: { code, message, ...(details !== undefined ? { details } : {}) } });
}

/** Central error handler: maps known errors to stable JSON and hides internals. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    return send(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return send(res, 400, ErrorCode.VALIDATION_ERROR, 'Request validation failed', details);
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = String((err.meta?.target as string[] | undefined)?.join(',') ?? '');
      if (target.includes('phone')) {
        return send(res, 409, ErrorCode.PHONE_ALREADY_EXISTS, 'A user with this phone number already exists');
      }
      return send(res, 409, ErrorCode.CONFLICT, 'Resource already exists');
    }
    if (err.code === 'P2025') return send(res, 404, ErrorCode.NOT_FOUND, 'Resource not found');
  }

  // Malformed JSON / payload too large from express.json()
  const status = (err as { status?: number; type?: string }).status;
  if (status === 400 && (err as { type?: string }).type === 'entity.parse.failed') {
    return send(res, 400, ErrorCode.VALIDATION_ERROR, 'Malformed JSON body');
  }
  if (status === 413) return send(res, 413, ErrorCode.VALIDATION_ERROR, 'Request body too large');

  (req.log ?? logger).error({ err }, 'Unhandled error');
  return send(res, 500, ErrorCode.INTERNAL_ERROR, 'An unexpected error occurred');
};
