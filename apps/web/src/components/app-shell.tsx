"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Activity,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Globe2,
  History,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Menu,
  MonitorCog,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import type { AuthenticatedUser } from "@sitesentinel/shared-types";
import { cn } from "@/lib/utils";
import { websiteRequest } from "@/lib/websites.client";

type ThemePreference = "LIGHT" | "DARK" | "SYSTEM";
type NavItem = { label: string; href: string; icon: typeof LayoutDashboard; adminOnly?: boolean };
type NavGroup = { label: string; items: NavItem[] };

const baseGroups: NavGroup[] = [
  { label: "OVERVIEW", items: [{ label: "Dashboard", href: "/", icon: LayoutDashboard }] },
  {
    label: "MONITORING",
    items: [
      { label: "Websites", href: "/websites", icon: Globe2 },
      { label: "Visual changes", href: "/visual-changes", icon: Activity },
      { label: "Baselines", href: "/baselines", icon: ShieldCheck },
      { label: "Uptime", href: "/uptime", icon: Gauge },
      { label: "Domain and SSL", href: "/domain-ssl", icon: LockKeyhole },
    ],
  },
  {
    label: "OPERATIONS",
    items: [
      { label: "Incidents", href: "/incidents", icon: Bell },
      { label: "Notifications", href: "/notifications", icon: Bell },
      { label: "Monitoring history", href: "/history", icon: History },
    ],
  },
  {
    label: "ACCOUNT",
    items: [
      { label: "Settings", href: "/settings", icon: Settings },
      { label: "Administration", href: "/admin", icon: Users, adminOnly: true },
    ],
  },
];

const themeOptions: Array<{ value: ThemePreference; label: string; Icon: typeof Sun }> = [
  { value: "LIGHT", label: "Light", Icon: Sun },
  { value: "DARK", label: "Dark", Icon: Moon },
  { value: "SYSTEM", label: "System", Icon: MonitorCog },
];

export function AppShell({ children, user }: { children: React.ReactNode; user: AuthenticatedUser }) {
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>("SYSTEM");
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [sidebarSaving, setSidebarSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const path = usePathname();
  const router = useRouter();
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const themeControlRef = useRef<HTMLDivElement>(null);
  const profileControlRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    void websiteRequest<{ preferences: { theme: ThemePreference; sidebarCollapsed: boolean } }>("/settings/preferences")
      .then(({ preferences }) => {
        if (!mounted) return;
        setTheme(preferences.theme);
        setCollapsed(preferences.sidebarCollapsed);
      })
      .catch(() => {
        if (mounted) setNotice("Appearance preferences could not be loaded. Defaults are being used.");
      })
      .finally(() => { if (mounted) setPreferencesReady(true); });
    const onSettingsUpdated = (event: Event) => {
      const preferences = (event as CustomEvent<{ theme?: ThemePreference; sidebarCollapsed?: boolean }>).detail;
      if (preferences.theme) setTheme(preferences.theme);
      if (preferences.sidebarCollapsed !== undefined) setCollapsed(preferences.sidebarCollapsed);
    };
    window.addEventListener("sitesentinel:settings-updated", onSettingsUpdated);
    return () => {
      mounted = false;
      window.removeEventListener("sitesentinel:settings-updated", onSettingsUpdated);
    };
  }, []);

  useEffect(() => {
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const apply = () => {
      document.documentElement.setAttribute("data-theme", theme === "DARK" || (theme === "SYSTEM" && media?.matches) ? "dark" : "light");
    };
    apply();
    media?.addEventListener("change", apply);
    return () => media?.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    if (!mobileOpen) return;
    const mobileTrigger = mobileTriggerRef.current;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLElement>("button, a")?.focus();
    return () => {
      document.body.style.overflow = oldOverflow;
      mobileTrigger?.focus();
    };
  }, [mobileOpen]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!themeControlRef.current?.contains(target)) setThemeOpen(false);
      if (!profileControlRef.current?.contains(target)) setProfileOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMobileOpen(false);
      setThemeOpen(false);
      setProfileOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const groups = baseGroups.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.adminOnly || user.role === "ADMIN"),
  }));
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map((name) => name[0]?.toUpperCase()).join("") || "SS";
  const breadcrumbs = getBreadcrumbs(path);

  async function logout(allDevices: boolean) {
    setLogoutBusy(true);
    setNotice("");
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
      setNotice("Sign out could not be completed. Try again.");
    } catch {
      setNotice("SiteSentinel could not reach the authentication service. Try again shortly.");
    } finally {
      setLogoutBusy(false);
    }
  }

  async function saveSidebar(next: boolean) {
    const previous = collapsed;
    setCollapsed(next);
    setSidebarSaving(true);
    setNotice("");
    try {
      await websiteRequest("/settings/preferences", "PATCH", { sidebarCollapsed: next });
    } catch {
      setCollapsed(previous);
      setNotice("Sidebar preference could not be saved.");
    } finally { setSidebarSaving(false); }
  }

  async function saveTheme(next: ThemePreference) {
    const previous = theme;
    setTheme(next);
    setThemeOpen(false);
    setNotice("");
    try {
      await websiteRequest("/settings/preferences", "PATCH", { theme: next });
    } catch {
      setTheme(previous);
      setNotice("Appearance preference could not be saved.");
    }
  }

  function onSidebarKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      setMobileOpen(false);
      return;
    }
    if (event.key !== "Tab" || !mobileOpen) return;
    const focusable = sidebarRef.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const sidebarWidth = collapsed ? "lg:w-[72px]" : "lg:w-[240px]";

  return (
    <div className="min-h-screen bg-canvas">
      <aside
        ref={sidebarRef}
        role={mobileOpen ? "dialog" : "complementary"}
        aria-label={mobileOpen ? "Main navigation" : "Workspace navigation"}
        aria-modal={mobileOpen ? true : undefined}
        onKeyDown={onSidebarKeyDown}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[min(17rem,calc(100vw-2rem))] flex-col border-r border-line bg-white transition-[transform,width,visibility] duration-200 lg:visible lg:translate-x-0",
          sidebarWidth,
          mobileOpen ? "visible translate-x-0 shadow-xl" : "invisible -translate-x-full lg:shadow-none",
        )}
      >
        <div className={cn("flex h-16 shrink-0 items-center border-b border-line px-4", collapsed && "lg:justify-center lg:px-2")}>
          <Link href="/" onClick={() => setMobileOpen(false)} className="flex min-w-0 items-center gap-2.5" aria-label="SiteSentinel home">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white"><ShieldCheck size={18} /></span>
            <span className={cn("truncate text-sm font-semibold tracking-tight", collapsed && "lg:hidden")}>Site<span className="text-accent">Sentinel</span></span>
          </Link>
          <button onClick={() => setMobileOpen(false)} className="ml-auto rounded-md p-2 text-muted hover:bg-slate-100 lg:hidden" aria-label="Close navigation"><X size={17} /></button>
        </div>

        <div className={cn("border-b border-line p-3", collapsed && "lg:px-2")}>
          <div className={cn("flex min-w-0 items-center gap-2.5 rounded-lg border border-line bg-white px-2.5 py-2", collapsed && "lg:justify-center lg:px-1")}>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent/10 text-[10px] font-bold text-accent">{initials}</span>
            <span className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}><span className="block truncate text-[11px] font-semibold">Personal workspace</span><span className="block truncate text-[10px] text-muted">{user.email}</span></span>
          </div>
        </div>

        <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {groups.map((group) => (
            <div key={group.label} className="mb-4 last:mb-0">
              <p className={cn("mb-1.5 px-2 text-[9px] font-semibold tracking-[.12em] text-slate-400", collapsed && "lg:hidden")} aria-hidden="true">{group.label}</p>
              {group.items.map((item) => {
                const active = path === item.href || (item.href !== "/" && path.startsWith(`${item.href}/`));
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "mb-0.5 flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-2 text-[11px] font-medium transition-colors",
                      active ? "bg-accent/10 text-accent" : "text-slate-600 hover:bg-slate-50 hover:text-ink",
                      collapsed && "lg:justify-center lg:px-0",
                    )}
                  >
                    <Icon size={16} strokeWidth={1.8} /><span className={cn("min-w-0 flex-1 truncate", collapsed && "lg:hidden")}>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={cn("shrink-0 border-t border-line p-3", collapsed && "lg:px-2")}>
          <div className={cn("flex items-center gap-2.5 rounded-lg bg-slate-50 p-2", collapsed && "lg:justify-center lg:px-1")}>
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">{initials}</div>
            <div className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}><p className="truncate text-[11px] font-semibold">{user.displayName}</p><p className="truncate text-[10px] text-muted">{user.role === "ADMIN" ? "Administrator" : "Workspace member"}</p></div>
            <span className={cn("text-muted", collapsed && "lg:hidden")} aria-label="Account status"><Check size={14} /></span>
          </div>
          <p className={cn("mt-2 flex items-center gap-1.5 px-1 text-[9px] text-muted", collapsed && "lg:hidden")}><ShieldCheck size={11} />Authorized websites only</p>
        </div>
        <button
          type="button"
          onClick={() => void saveSidebar(!collapsed)}
          className="absolute -right-3 top-[72px] hidden h-6 w-6 items-center justify-center rounded-full border border-line bg-white text-muted shadow-soft hover:text-ink lg:flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={!collapsed}
          disabled={!preferencesReady || sidebarSaving}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
        </button>
      </aside>

      {mobileOpen && <button className="fixed inset-0 z-30 bg-slate-950/35 lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation overlay" />}

      <div className={cn("min-h-screen transition-[padding] duration-200", collapsed ? "lg:pl-[72px]" : "lg:pl-[240px]")}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/95 px-3 backdrop-blur sm:px-5 lg:px-7">
          <button ref={mobileTriggerRef} type="button" className="rounded-md p-2 text-muted hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={mobileOpen}><Menu size={18} /></button>
          <Breadcrumbs items={breadcrumbs} />
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div ref={themeControlRef} className="relative">
              <button type="button" onClick={() => setThemeOpen((open) => !open)} disabled={!preferencesReady} aria-label={`Appearance: ${theme.toLowerCase()}`} aria-haspopup="menu" aria-expanded={themeOpen} title={`Appearance: ${theme.toLowerCase()}`} className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-slate-100 disabled:opacity-50">
                {theme === "DARK" ? <Moon size={16} /> : theme === "LIGHT" ? <Sun size={16} /> : <MonitorCog size={16} />}
              </button>
              {themeOpen && <div role="menu" aria-label="Choose appearance" className="absolute right-0 top-11 z-50 w-40 rounded-lg border border-line bg-white p-1.5 shadow-lg">
                {themeOptions.map(({ value, label, Icon }) => <button key={value} type="button" role="menuitemradio" aria-checked={theme === value} onClick={() => void saveTheme(value)} className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-ink hover:bg-slate-50"><Icon size={14} className="text-muted" />{label}{theme === value && <Check size={13} className="ml-auto text-accent" />}</button>)}
              </div>}
            </div>
            <Link href="/notifications" className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-slate-100" aria-label="Notifications and delivery settings" title="Notifications"><Bell size={16} /></Link>
            <span className="hidden h-5 w-px bg-line sm:block" />
            <div ref={profileControlRef} className="relative">
              <button type="button" onClick={() => setProfileOpen((open) => !open)} aria-expanded={profileOpen} aria-haspopup="menu" aria-label={`Account menu for ${user.displayName}`} className="flex h-9 items-center gap-2 rounded-md px-1.5 hover:bg-slate-50 sm:px-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">{initials}</span>
                <span className="hidden max-w-36 truncate text-[11px] font-medium text-ink sm:block">{user.displayName}</span><ChevronDown size={13} className="text-muted" />
              </button>
              {profileOpen && <div role="menu" aria-label="Account actions" className="absolute right-0 top-11 z-50 w-60 rounded-lg border border-line bg-white p-1.5 shadow-lg">
                <div className="border-b border-line px-2.5 py-2"><p className="truncate text-xs font-semibold text-ink">{user.displayName}</p><p className="truncate text-[10px] text-muted">{user.email}</p></div>
                {logoutBusy && <p role="status" className="px-2.5 py-2 text-[10px] text-muted">Signing out…</p>}
                <button role="menuitem" type="button" disabled={logoutBusy} onClick={() => void logout(false)} className="mt-1 flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-ink hover:bg-slate-50 disabled:opacity-60"><LogOut size={14} />Sign out</button>
                <button role="menuitem" type="button" disabled={logoutBusy} onClick={() => void logout(true)} className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs text-ink hover:bg-slate-50 disabled:opacity-60"><ShieldCheck size={14} />Sign out all devices</button>
              </div>}
            </div>
          </div>
        </header>

        {notice && <div role="status" className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-line bg-white px-3 py-2.5 text-xs text-ink shadow-lg">{notice}<button type="button" className="ml-3 text-accent underline" onClick={() => setNotice("")}>Dismiss</button></div>}
        <main id="main-content" className="mx-auto min-h-[calc(100vh-8rem)] max-w-[1600px] px-3 py-5 sm:px-5 sm:py-6 lg:px-7 lg:py-7">{children}</main>
        <footer className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line px-3 py-3 text-[10px] text-muted sm:px-5 lg:px-7"><span>SiteSentinel · Private workspace</span><span>Checks only run for authorized websites</span></footer>
      </div>
    </div>
  );
}

function Breadcrumbs({ items }: { items: Array<{ label: string; href?: string }> }) {
  return <nav aria-label="Breadcrumb" className="min-w-0">
    <ol className="flex min-w-0 items-center gap-1.5 text-[11px]">
      {items.map((item, index) => <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
        {index > 0 && <span aria-hidden="true" className="text-slate-300">/</span>}
        {item.href && index < items.length - 1 ? <Link href={item.href} className="hidden max-w-28 truncate text-muted hover:text-ink sm:block">{item.label}</Link> : <span aria-current="page" className="max-w-[38vw] truncate font-medium text-ink sm:max-w-52">{item.label}</span>}
      </li>)}
    </ol>
  </nav>;
}

function getBreadcrumbs(path: string): Array<{ label: string; href?: string }> {
  if (path === "/") return [{ label: "Dashboard", href: "/" }];
  if (path === "/websites/new") return [{ label: "Websites", href: "/websites" }, { label: "Add website" }];
  if (/^\/websites\/[^/]+\/settings$/.test(path)) return [{ label: "Websites", href: "/websites" }, { label: "Website", href: path.replace(/\/settings$/, "") }, { label: "Settings" }];
  if (/^\/websites\/[^/]+/.test(path)) return [{ label: "Websites", href: "/websites" }, { label: path.endsWith("/settings") ? "Website settings" : "Website" }];
  if (/^\/comparisons\/[^/]+/.test(path)) return [{ label: "Visual changes", href: "/visual-changes" }, { label: "Comparison" }];
  if (/^\/incidents\/[^/]+/.test(path)) return [{ label: "Incidents", href: "/incidents" }, { label: "Incident details" }];
  const current = baseGroups.flatMap((group) => group.items).find((item) => item.href === path || (item.href !== "/" && path.startsWith(`${item.href}/`)));
  return current ? [{ label: "Workspace", href: "/" }, { label: current.label }] : [{ label: "Workspace", href: "/" }, { label: "Dashboard" }];
}
