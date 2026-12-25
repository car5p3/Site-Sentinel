"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { websiteRequest } from "@/lib/websites.client";

export default function VerifyEmailPage() {
  const [state, setState] = useState<{ status: "loading" | "success" | "error"; message: string }>({ status: "loading", message: "Checking the verification link…" });

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    window.history.replaceState(null, "", "/verify-email");
    if (!token) {
      void Promise.resolve().then(() => setState({ status: "error", message: "This email verification link is incomplete." }));
      return;
    }
    void websiteRequest<{ email: string }>("/settings/email/verify", "POST", { token })
      .then(({ email }) => setState({ status: "success", message: `${email} is now your verified account address. Sign in again to continue.` }))
      .catch((error: unknown) => setState({ status: "error", message: error instanceof Error ? error.message : "This email verification link is invalid or expired." }));
  }, []);

  return <main className="mx-auto mt-20 max-w-md rounded-2xl border border-line bg-white p-6 shadow-soft"><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-teal">SiteSentinel account</p><h1 className="mt-2 text-xl font-semibold text-ink">Verify email address</h1><p role={state.status === "error" ? "alert" : "status"} className="mt-3 text-sm leading-6 text-muted">{state.message}</p>{state.status !== "loading" && <Link href="/login" className="mt-5 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">Go to sign in</Link>}</main>;
}
