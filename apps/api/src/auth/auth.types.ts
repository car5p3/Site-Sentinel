import type { Request } from "express";
import type { UserRole } from "@sitesentinel/database";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
  authSessionId?: string;
}

export interface ValidatedSession {
  user: AuthenticatedUser;
  sessionId: string;
}
