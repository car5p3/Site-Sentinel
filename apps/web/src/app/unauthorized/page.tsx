import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export default function UnauthorizedPage() {
  return <main className="flex min-h-screen items-center justify-center bg-canvas px-5"><section className="max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-soft"><span className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-amber-50 text-amber-700"><ShieldAlert size={21} /></span><h1 className="text-xl font-semibold text-ink">Sign in required</h1><p className="mt-2 text-sm leading-6 text-muted">Sign in to access your SiteSentinel workspace.</p><Link href="/login" className="mt-5 inline-flex h-9 items-center rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700">Go to sign in</Link></section></main>;
}
