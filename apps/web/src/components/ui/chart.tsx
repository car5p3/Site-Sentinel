"use client";

import type { ReactNode } from "react";
import { ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

export function ChartContainer({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return <div role="img" aria-label={label} className={cn("h-56 min-w-0 w-full", className)}><ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer></div>;
}

export function ChartTooltipStyle() {
  return { backgroundColor: "rgb(var(--ss-surface-rgb))", border: "1px solid rgb(var(--ss-line-rgb))", borderRadius: 8, color: "rgb(var(--ss-ink-rgb))", fontSize: 11, boxShadow: "0 8px 20px rgb(15 23 42 / 10%)" } as const;
}
