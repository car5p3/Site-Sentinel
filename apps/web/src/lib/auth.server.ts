import "server-only";
import { cookies } from "next/headers";
import type { AuthenticatedUser } from "@sitesentinel/shared-types";

const SESSION_COOKIE_NAME = "sitesentinel_session";

function apiBaseUrl(): string {
  return (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4000/api/v1").replace(/\/$/, "");
}

export interface AuthState {
  user: AuthenticatedUser | null;
  hasSessionCookie: boolean;
  cookieHeader: string | null;
}

export async function getAuthState(): Promise<AuthState> {
  const cookie = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!cookie) return { user: null, hasSessionCookie: false, cookieHeader: null };

  const cookieHeader = `${SESSION_COOKIE_NAME}=${cookie}`;
  const response = await fetch(`${apiBaseUrl()}/auth/me`, {
    headers: { Cookie: cookieHeader },
    cache: "no-store",
  });
  if (response.status === 401) return { user: null, hasSessionCookie: true, cookieHeader };
  if (!response.ok) throw new Error(`Authentication service returned ${response.status}.`);

  const payload = (await response.json()) as { user: AuthenticatedUser };
  return { user: payload.user, hasSessionCookie: true, cookieHeader };
}

export function internalApiBaseUrl(): string {
  return apiBaseUrl();
}
