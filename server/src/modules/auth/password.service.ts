import argon2 from 'argon2';
import { AppError } from '../../common/errors.js';

// OWASP-recommended Argon2id baseline (19 MiB memory, 2 iterations, 1 lane).
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, ARGON2_OPTIONS);
}

let dummyHash: Promise<string> | undefined;

/**
 * Runs a real verification against a throwaway hash so that "unknown phone" takes
 * the same time as "wrong password" and response timing does not reveal accounts.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword('dummy-password-for-timing-equalization');
  await verifyPassword(await dummyHash, password);
  return false;
}

/** Contextual rules on top of the schema-level password policy. */
export function assertPasswordAllowed(password: string, context: { phone: string }) {
  const nationalNumber = context.phone.replace(/\D/g, '').slice(-10);
  if (nationalNumber.length >= 6 && password.replace(/\D/g, '').includes(nationalNumber)) {
    throw AppError.badRequest('Password must not contain your phone number');
  }
}
