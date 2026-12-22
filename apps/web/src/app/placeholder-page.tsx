import { ArrowUpRight, CircleDashed } from "lucide-react";
import Link from "next/link";
export function PlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div>
      <div className="mb-7">
        <p className="mb-1 text-[11px] font-medium text-muted">Workspace</p>
        <h1 className="text-[25px] font-semibold tracking-[-.04em]">{title}</h1>
        <p className="mt-1 text-[13px] text-muted">{description}</p>
      </div>
      <div className="flex min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-[#d9e2e7] bg-white px-6 text-center">
        <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-slate-50 text-slate-400">
          <CircleDashed size={20} />
        </span>
        <h2 className="text-sm font-semibold">Nothing to show yet</h2>
        <p className="mt-1.5 max-w-sm text-xs leading-5 text-muted">
          This area is ready for setup. No monitoring data is generated until
          the relevant feature is configured.
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1 text-[11px] font-medium text-teal hover:underline"
        >
          Back to dashboard <ArrowUpRight size={12} />
        </Link>
      </div>
    </div>
  );
}
