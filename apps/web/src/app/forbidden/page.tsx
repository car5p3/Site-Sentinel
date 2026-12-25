import Link from "next/link";
import { ShieldX } from "lucide-react";

export default function ForbiddenPage() {
  return <main className="flex min-h-screen items-center justify-center bg-canvas px-5"><section className="max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-soft"><span className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-red-50 text-red-700"><ShieldX size={21} /></span><h1 className="text-xl font-semibold text-ink">Access denied</h1><p className="mt-2 text-sm leading-6 text-muted">Your account does not have permission to open this page.</p><Link href="/" className="mt-5 inline-flex h-9 items-center rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700">Return to workspace</Link></section></main>;
}
