import type { UserRole } from '@prisma/client';

export interface AuthContext {
  userId: string;
  role: UserRole;
  branchId: string;
  employeeId: string | null;
  branchIds: string[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
