export const PUBLIC_ROUTE_KEY = "sitesentinel:is-public";
export const REQUIRED_ROLES_KEY = "sitesentinel:required-roles";
export const SESSION_COOKIE_NAME = "sitesentinel_session";
export const SECURE_SESSION_COOKIE_NAME = "__Host-sitesentinel_session";
export function sessionCookieName(secure: boolean): string {
  return secure ? SECURE_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_LIFETIME_MS = 60 * 60 * 1000;
export const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
