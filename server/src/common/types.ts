import type { Role } from '@prisma/client';

/** Authenticated principal attached to each request by the authenticate middleware. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  roles: Role[];
  mustChangePassword: boolean;
  /** Present when the user has the corresponding profile; used by relationship policies. */
  teacherProfileId: string | null;
  studentProfileId: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
