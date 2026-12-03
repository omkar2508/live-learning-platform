import { afterAll, beforeEach } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { outbox, resetDatabase } from './helpers.js';

beforeEach(async () => {
  await resetDatabase();
  outbox().length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});
