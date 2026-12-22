import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export default function ResetPasswordPage() {
  return <Suspense fallback={<div className="h-[420px] animate-pulse rounded-2xl border border-line bg-white" />}><AuthForm mode="reset" /></Suspense>;
}
