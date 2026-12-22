import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export default function RegisterPage() {
  return <Suspense fallback={<div className="h-[520px] animate-pulse rounded-2xl border border-line bg-white" />}><AuthForm mode="register" /></Suspense>;
}
