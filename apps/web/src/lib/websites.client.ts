"use client";

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1").replace(/\/$/, "");

export class WebsiteRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "WebsiteRequestError";
  }
}

export async function websiteRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new WebsiteRequestError("SiteSentinel could not reach the API. Try again shortly.", 0);
  }

  let payload: unknown = null;
  try { payload = await response.json(); } catch { /* Empty success and proxy responses are handled below. */ }
  if (!response.ok) {
    const data = payload as { message?: string | string[] } | null;
    const message = Array.isArray(data?.message) ? data.message.join(" ") : data?.message;
    throw new WebsiteRequestError(message ?? "The website request could not be completed.", response.status);
  }
  return payload as T;
}
