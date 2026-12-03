import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Validates and replaces req.body / req.query / req.params with the parsed output,
 * so handlers only ever see validated, normalized data. ZodErrors are converted to
 * 400 responses by the central error handler.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    if (schemas.params) {
      Object.defineProperty(req, 'params', { value: schemas.params.parse(req.params), writable: true });
    }
    if (schemas.query) {
      // req.query is a getter in Express 5, so it must be redefined rather than assigned.
      Object.defineProperty(req, 'query', { value: schemas.query.parse(req.query), writable: true });
    }
    if (schemas.body) {
      req.body = schemas.body.parse(req.body ?? {});
    }
    next();
  };
}
