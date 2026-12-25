import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { getAuthState } from "@/lib/auth.server";

export default async function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const state = await getAuthState();
  if (state.user) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[440px]">
        <Link href="/login" className="mb-8 flex items-center justify-center gap-2.5 text-[15px] font-semibold tracking-tight text-ink">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white"><ShieldCheck size={20} /></span>
          <span>site<span className="text-teal">sentinel</span></span>
        </Link>
        {children}
        <p className="mt-7 text-center text-[11px] text-muted">Monitoring for websites you own or are authorized to monitor.</p>
      </div>
    </main>
  );
}
