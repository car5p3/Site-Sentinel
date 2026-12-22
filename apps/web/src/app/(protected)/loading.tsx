export default function ProtectedLoading() {
  return (
    <div aria-label="Loading your workspace" aria-busy="true" className="animate-pulse space-y-5">
      <div className="h-3 w-28 rounded bg-slate-200" />
      <div className="h-8 w-64 rounded bg-slate-200" />
      <div className="h-4 w-96 max-w-full rounded bg-slate-200" />
      <div className="mt-8 h-52 rounded-xl border border-line bg-white" />
    </div>
  );
}
