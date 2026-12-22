"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Gauge,
  Globe2,
  History,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import type { AuthenticatedUser } from "@sitesentinel/shared-types";
import { cn } from "@/lib/utils";

const baseGroups = [
  {
    label: "WORKSPACE",
    items: [
      { label: "Dashboard", href: "/", icon: LayoutDashboard },
      { label: "Websites", href: "/websites", icon: Globe2 },
      { label: "Visual Changes", href: "/visual-changes", icon: Activity },
      { label: "Baselines", href: "/baselines", icon: ShieldCheck },
      { label: "Uptime", href: "/uptime", icon: Gauge },
      { label: "Domain & SSL", href: "/domain-ssl", icon: LockKeyhole },
      { label: "Incidents", href: "/incidents", icon: Bell },
    ],
  },
  {
    label: "MANAGE",
    items: [
      { label: "Notifications", href: "/notifications", icon: SlidersHorizontal },
      { label: "History", href: "/history", icon: History },
    ],
  },
  {
    label: "PREFERENCES",
    items: [
      { label: "Settings", href: "/settings", icon: Settings },
      { label: "Admin", href: "/admin", icon: Users, adminOnly: true },
    ],
  },
];

export function AppShell({ children, user }: { children: React.ReactNode; user: AuthenticatedUser }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const path = usePathname();
  const router = useRouter();
  const groups = baseGroups.map(group => ({
    ...group,
    items: group.items.filter(item => !("adminOnly" in item) || user.role === "ADMIN"),
  }));
  const currentPage = groups.flatMap(group => group.items).find(item => item.href === path || (item.href !== "/" && path.startsWith(`${item.href}/`)))?.label ?? (path.startsWith("/admin") ? "Admin" : "Dashboard");
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map(name => name[0]?.toUpperCase()).join("") || "SS";

  async function logout(allDevices: boolean) {
    setLogoutBusy(true);
    setLogoutError("");
    try {
      const apiUrl = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1").replace(/\/$/, "");
      const response = await fetch(`${apiUrl}/auth/${allDevices ? "logout-all" : "logout"}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      if (response.ok || response.status === 401) {
        router.replace("/login");
        router.refresh();
        return;
      }
      setLogoutError("Sign out could not be completed. Try again.");
    } catch {
      setLogoutError("SiteSentinel could not reach the authentication service. Try again shortly.");
    } finally {
      setLogoutBusy(false);
    }
  }

  return (
    <div className="min-h-screen">
      <aside className={cn("fixed inset-y-0 left-0 z-40 flex flex-col border-r border-line bg-white transition-all", collapsed ? "w-[76px]" : "w-[248px]", mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0")}>
        <div className={cn("flex h-[68px] items-center border-b border-line px-5", collapsed && "justify-center px-2")}>
          <Link href="/" className="flex items-center gap-3" aria-label="SiteSentinel home">
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-teal text-white"><ShieldCheck size={19} /></span>
            {!collapsed && <span className="text-[15px] font-semibold tracking-tight">site<span className="text-teal">sentinel</span></span>}
          </Link>
          <button onClick={() => setMobileOpen(false)} className="ml-auto rounded p-1 text-muted md:hidden" aria-label="Close navigation"><X size={18} /></button>
        </div>

        <div className="border-b border-line p-3">
          <div className={cn("flex w-full items-center gap-3 rounded-lg border border-line px-2.5 py-2 text-left", collapsed && "justify-center")}>
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#eef4f5] text-[10px] font-bold text-teal">{initials}</span>
            {!collapsed && <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">Personal workspace</span><span className="block truncate text-[10px] text-muted">{user.email}</span></span>}
          </div>
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map(group => <div key={group.label} className="mb-5">
            <p className={cn("mb-2 px-2 text-[9px] font-semibold tracking-[.14em] text-slate-400", collapsed && "text-center")} aria-hidden="true">{collapsed ? "···" : group.label}</p>
            {group.items.map(item => {
              const active = path === item.href || (item.href !== "/" && path.startsWith(`${item.href}/`));
              const Icon = item.icon;
              return <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)} title={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined} className={cn("mb-0.5 flex h-9 items-center gap-3 rounded-lg px-2.5 text-[12px] font-medium transition-colors", active ? "bg-[#e9f5f3] text-teal" : "text-[#526172] hover:bg-slate-50 hover:text-ink", collapsed && "justify-center px-0")}>
                <Icon size={16} strokeWidth={1.8} />{!collapsed && <span className="flex-1">{item.label}</span>}
              </Link>;
            })}
          </div>)}
        </nav>

        <div className="border-t border-line p-3">
          <Link href="/settings" className={cn("flex h-9 items-center gap-3 rounded-lg px-2.5 text-xs text-muted hover:bg-slate-50", collapsed && "justify-center")} title={collapsed ? "Help & support" : undefined}><CircleHelp size={16} />{!collapsed && "Help & support"}</Link>
          <div className={cn("mt-2 flex items-center gap-2.5 rounded-lg bg-slate-50 p-2", collapsed && "justify-center")}>
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#dcebe8] text-[10px] font-semibold text-teal">{initials}</div>
            {!collapsed && <div className="min-w-0"><p className="truncate text-[11px] font-semibold">{user.displayName}</p><p className="truncate text-[10px] text-muted">{user.role === "ADMIN" ? "Administrator" : "Workspace member"}</p></div>}
          </div>
        </div>
        <button onClick={() => setCollapsed(value => !value)} className="absolute -right-3 top-[76px] hidden h-6 w-6 items-center justify-center rounded-full border border-line bg-white text-muted shadow-soft md:flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>{collapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}</button>
      </aside>

      {mobileOpen && <button className="fixed inset-0 z-30 bg-slate-950/25 md:hidden" onClick={() => setMobileOpen(false)} aria-label="Close menu overlay" />}
      <div className={cn("min-h-screen transition-[padding]", collapsed ? "md:pl-[76px]" : "md:pl-[248px]")}>
        <header className="sticky top-0 z-20 flex h-[68px] items-center border-b border-line bg-white/95 px-4 backdrop-blur md:px-7">
          <button className="mr-3 rounded-lg p-2 text-muted hover:bg-slate-100 md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={18} /></button>
          <div className="hidden items-center gap-2 text-xs text-muted sm:flex"><span>Workspace</span><span className="text-slate-300">/</span><span className="font-medium text-ink">{currentPage}</span></div>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[10px] text-muted lg:block">Configuration only · checks are not scheduled</span>
            <Link href="/notifications" className="rounded-lg p-2 text-muted hover:bg-slate-50" aria-label="Notifications"><Bell size={17} /></Link>
            <span className="hidden h-5 w-px bg-line sm:block" />
            <div className="relative">
              <button type="button" onClick={() => { setProfileOpen(open => !open); setLogoutError(""); }} aria-expanded={profileOpen} aria-haspopup="menu" aria-label={`Account menu for ${user.displayName}`} className="flex h-9 items-center gap-2 rounded-lg px-2 hover:bg-slate-50">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#dcebe8] text-[10px] font-semibold text-teal">{initials}</span>
                <span className="hidden max-w-36 truncate text-[11px] font-medium text-ink sm:block">{user.displayName}</span><ChevronDown size={13} className="text-muted" />
              </button>
              {profileOpen && <div role="menu" className="absolute right-0 top-11 z-50 w-64 rounded-xl border border-line bg-white p-2 shadow-lg">
                <div className="border-b border-line px-3 py-2"><p className="truncate text-xs font-semibold text-ink">{user.displayName}</p><p className="truncate text-[10px] text-muted">{user.email}</p></div>
                {logoutError && <p role="alert" className="mx-2 mt-2 rounded bg-red-50 px-2 py-1.5 text-[10px] text-red-700">{logoutError}</p>}
                <button role="menuitem" type="button" disabled={logoutBusy} onClick={() => void logout(false)} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-[#526172] hover:bg-slate-50 disabled:opacity-60"><LogOut size={14} />Sign out</button>
                <button role="menuitem" type="button" disabled={logoutBusy} onClick={() => void logout(true)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-[#526172] hover:bg-slate-50 disabled:opacity-60"><ShieldCheck size={14} />Sign out all devices</button>
              </div>}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-7 md:py-8">{children}</main>
        <footer className="mx-auto flex max-w-[1440px] items-center justify-between border-t border-line px-4 py-4 text-[10px] text-slate-400 md:px-7"><span>SiteSentinel · Private workspace</span><span>Authorized websites only</span></footer>
      </div>
    </div>
  );
}
