import type { RequestHandler } from 'express';
import { AppError } from '../common/errors.js';
import { hasPermissions, type Permission } from '../common/rbac/permissions.js';
import { hasAnyRole, type Role } from '../common/rbac/roles.js';

/** Requires every listed permission. Must run after authenticate(). */
export function requirePermissions(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw AppError.unauthenticated();
    if (!hasPermissions(req.auth.roles, permissions)) throw AppError.forbidden();
    next();
  };
}

/** Requires at least one of the listed roles. Must run after authenticate(). */
export function requireRoles(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw AppError.unauthenticated();
    if (!hasAnyRole(req.auth.roles, ...roles)) throw AppError.forbidden();
    next();
  };
}
