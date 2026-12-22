import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export default function ForgotPasswordPage() {
  return <Suspense fallback={<div className="h-[360px] animate-pulse rounded-2xl border border-line bg-white" />}><AuthForm mode="forgot" /></Suspense>;
}
