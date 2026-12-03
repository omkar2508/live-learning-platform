import { execSync } from 'node:child_process';
import path from 'node:path';

/** Applies all migrations to the isolated test database once per test run. */
export default function setup() {
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
