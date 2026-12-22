import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getAuthState } from "@/lib/auth.server";

export default async function ProtectedLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const state = await getAuthState();
  if (!state.user) redirect(state.hasSessionCookie ? "/login?reason=expired" : "/login");
  return <AppShell user={state.user}>{children}</AppShell>;
}
