import { redirect } from "next/navigation";
import { getAuthState } from "@/lib/auth.server";
import { AdminDashboard } from "@/components/admin/admin-dashboard";

export default async function AdminPage() {
  const state = await getAuthState();
  if (!state.user) redirect("/login?reason=expired");
  if (state.user.role !== "ADMIN") redirect("/forbidden");
  return <AdminDashboard />;
}
