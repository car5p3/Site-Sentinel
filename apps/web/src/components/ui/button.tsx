import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva("inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-50", {
  variants: { variant: { default: "bg-blue-600 text-white hover:bg-blue-700", outline: "border border-line bg-white text-ink hover:bg-slate-50", ghost: "text-muted hover:bg-slate-100 hover:text-ink", soft: "bg-accent/10 text-accent hover:bg-accent/15" }, size: { default: "h-9 px-3.5", icon: "h-9 w-9", sm: "h-8 px-3 text-xs" } }, defaultVariants: { variant: "default", size: "default" }
});
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { asChild?: boolean };
export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) { const Comp = asChild ? Slot : "button"; return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />; }
