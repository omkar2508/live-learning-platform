import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'vitest/config';

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env'), quiet: true });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL must be set (see .env.example)');
// Tests truncate every table — never let them touch the development database.
if (testDatabaseUrl === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must point to a different database than DATABASE_URL');
}

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['./tests/global-setup.ts'],
    setupFiles: ['./tests/setup.ts'],
    // One shared database: run files sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
      MAIL_TRANSPORT: 'memory',
      LOGIN_RATE_LIMIT_MAX: '5',
      AUTH_RATE_LIMIT_MAX: '100000',
      APP_URL: 'http://localhost:5173',
      // Uploaded test files never touch the real private storage directory.
      STORAGE_DIR: path.join(os.tmpdir(), 'llp-test-storage'),
    },
  },
});
