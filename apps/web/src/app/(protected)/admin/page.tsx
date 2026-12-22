import { redirect } from "next/navigation";
import { getAuthState, internalApiBaseUrl } from "@/lib/auth.server";

interface AdminUserRow {
  id: string;
  displayName: string;
  email: string;
  role: "USER" | "ADMIN";
  createdAt: string;
  disabledAt: string | null;
}

export default async function AdminPage() {
  const state = await getAuthState();
  if (!state.user) redirect("/login?reason=expired");
  if (state.user.role !== "ADMIN") redirect("/forbidden");
  const response = await fetch(`${internalApiBaseUrl()}/admin/users?page=1&pageSize=50`, {
    headers: { Cookie: state.cookieHeader ?? "" },
    cache: "no-store",
  });
  if (response.status === 401) redirect("/login?reason=expired");
  if (response.status === 403) redirect("/forbidden");
  if (!response.ok) throw new Error("Could not load the administrator user list.");
  const result = (await response.json()) as { users: AdminUserRow[]; total: number };

  return <div>
    <div className="mb-6"><p className="mb-1 text-[11px] font-medium text-muted">Administration</p><h1 className="text-[25px] font-semibold tracking-[-.04em] text-ink">User accounts</h1><p className="mt-1 text-[13px] text-muted">Account access and role assignments. {result.total} total.</p></div>
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-soft">
      <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="border-b border-line bg-slate-50/80 text-[10px] uppercase tracking-[.08em] text-muted"><tr><th className="px-4 py-3 font-semibold">Name</th><th className="px-4 py-3 font-semibold">Email</th><th className="px-4 py-3 font-semibold">Role</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold">Created</th></tr></thead><tbody className="divide-y divide-line">{result.users.map(user => <tr key={user.id}><td className="px-4 py-3 font-medium text-ink">{user.displayName}</td><td className="px-4 py-3 text-muted">{user.email}</td><td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-medium">{user.role}</span></td><td className="px-4 py-3 text-muted">{user.disabledAt ? "Disabled" : "Active"}</td><td className="px-4 py-3 text-muted">{new Date(user.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>
      {!result.users.length && <p className="px-4 py-8 text-center text-xs text-muted">No user accounts found.</p>}
    </div>
  </div>;
}
