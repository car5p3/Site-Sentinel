"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";
import { authRequest, AuthRequestError } from "@/lib/auth.client";

type AuthMode = "login" | "register" | "forgot" | "reset";

function messageFor(error: unknown): string {
  return error instanceof AuthRequestError ? error.message : "Something went wrong. Please try again.";
}

export function AuthForm({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const token = searchParams.get("token") ?? "";
  const expired = mode === "login" && searchParams.get("reason") === "expired";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      if (mode === "login") {
        await authRequest("/auth/login", { email: values.email, password: values.password });
        const requestedPath = searchParams.get("next");
        router.replace(requestedPath?.startsWith("/") && !requestedPath.startsWith("//") ? requestedPath : "/");
        router.refresh();
      } else if (mode === "register") {
        await authRequest("/auth/register", {
          displayName: values.displayName,
          email: values.email,
          password: values.password,
          confirmPassword: values.confirmPassword,
          termsAccepted: values.termsAccepted === "on",
        });
        router.replace("/");
        router.refresh();
      } else if (mode === "forgot") {
        await authRequest("/auth/password/forgot", { email: values.email });
        setNotice("If an account exists for this email, password reset instructions are on their way.");
      } else {
        if (!token) throw new AuthRequestError("This password reset link is missing its token.", 400);
        await authRequest("/auth/password/reset", {
          token,
          newPassword: values.password,
          confirmPassword: values.confirmPassword,
        });
        setNotice("Password updated. Sign in with your new password.");
      }
    } catch (submitError) {
      setError(messageFor(submitError));
    } finally {
      setBusy(false);
    }
  }

  const title = { login: "Welcome back", register: "Create your account", forgot: "Reset your password", reset: "Choose a new password" }[mode];
  const description = {
    login: "Sign in to your monitoring workspace.",
    register: "Start with a secure account for your authorized monitoring work.",
    forgot: "Enter your account email and we’ll send a single-use reset link if it exists.",
    reset: "Use at least 12 characters with upper and lowercase letters, a number, and a symbol.",
  }[mode];

  return (
    <section className="rounded-2xl border border-line bg-white px-6 py-7 shadow-soft sm:px-8">
      <div className="mb-6">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-[#e9f5f3] text-teal"><ShieldCheck size={19} /></div>
        <h1 className="text-[23px] font-semibold tracking-[-.035em] text-ink">{title}</h1>
        <p className="mt-1.5 text-[12px] leading-5 text-muted">{description}</p>
      </div>

      {expired && <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">Your session expired. Sign in to continue.</p>}
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">{notice}</p>}

      {!notice || mode === "register" || mode === "login" ? <form onSubmit={submit} className="space-y-4">
        {mode === "register" && <Field label="Full name" name="displayName" autoComplete="name" minLength={2} maxLength={160} required />}
        {(mode === "login" || mode === "register" || mode === "forgot") && <Field label="Email address" name="email" type="email" autoComplete="email" maxLength={320} required />}
        {(mode === "login" || mode === "register" || mode === "reset") && <PasswordField label={mode === "reset" ? "New password" : "Password"} name="password" autoComplete={mode === "login" ? "current-password" : "new-password"} visible={showPassword} onToggle={() => setShowPassword(value => !value)} />}
        {(mode === "register" || mode === "reset") && <PasswordField label="Confirm password" name="confirmPassword" autoComplete="new-password" visible={showPassword} onToggle={() => setShowPassword(value => !value)} />}
        {mode === "register" && <label className="flex items-start gap-2.5 text-[11px] leading-4 text-[#526172]"><input className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#168c84]" type="checkbox" name="termsAccepted" required /><span>I accept the terms and confirm I’m authorized to monitor the websites I add.</span></label>}
        <button type="submit" disabled={busy} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#147f78] px-4 text-xs font-semibold text-white transition hover:bg-[#106c66] disabled:cursor-not-allowed disabled:opacity-65">
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <>{mode === "login" ? "Sign in" : mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : "Update password"}<ArrowRight size={14} /></>}
        </button>
      </form> : null}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[11px]">
        {mode === "login" && <><Link className="font-medium text-teal hover:underline" href="/forgot-password">Forgot password?</Link><span className="text-muted">New to SiteSentinel? <Link className="font-medium text-teal hover:underline" href="/register">Create an account</Link></span></>}
        {mode === "register" && <span className="text-muted">Already have an account? <Link className="font-medium text-teal hover:underline" href="/login">Sign in</Link></span>}
        {(mode === "forgot" || mode === "reset") && <Link className="font-medium text-teal hover:underline" href="/login">Back to sign in</Link>}
      </div>
    </section>
  );
}

function Field({ label, name, type = "text", autoComplete, minLength, maxLength, required }: { label: string; name: string; type?: string; autoComplete?: string; minLength?: number; maxLength?: number; required?: boolean }) {
  return <label className="block text-[11px] font-medium text-[#526172]">{label}<input name={name} type={type} autoComplete={autoComplete} minLength={minLength} maxLength={maxLength} required={required} className="mt-1.5 h-10 w-full rounded-lg border border-line bg-white px-3 text-[13px] text-ink outline-none transition placeholder:text-slate-400 focus:border-teal focus:ring-2 focus:ring-teal/10" /></label>;
}

function PasswordField({ label, name, autoComplete, visible, onToggle }: { label: string; name: string; autoComplete: string; visible: boolean; onToggle: () => void }) {
  const Icon = visible ? EyeOff : Eye;
  return <label className="block text-[11px] font-medium text-[#526172]">{label}<span className="relative mt-1.5 block"><input name={name} type={visible ? "text" : "password"} autoComplete={autoComplete} minLength={12} maxLength={128} required className="h-10 w-full rounded-lg border border-line bg-white px-3 pr-10 text-[13px] text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/10" /><button type="button" onClick={onToggle} aria-label={visible ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted hover:text-ink"><Icon size={15} /></button></span></label>;
}
