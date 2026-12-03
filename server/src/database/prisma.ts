import { PrismaClient } from '@prisma/client';
import { isProduction } from '../config/env.js';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/** Single shared Prisma client (reused across tsx hot reloads in development). */
export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (!isProduction) globalForPrisma.prisma = prisma;

export type TransactionClient = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
