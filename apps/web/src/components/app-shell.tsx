"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { FileBarChart, FolderKanban, LayoutDashboard, LogOut, Plus, ReceiptText, Tags, UserRound, Users } from "lucide-react";
import type { SessionUser } from "@tem/shared";
import type { ReactNode } from "react";
import { api } from "@/lib/api";
import { useOnline } from "@/lib/pwa";
import { cx } from "./ui";
import { AppMark } from "./auth-screen";

const main = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/transactions", label: "Transactions", icon: ReceiptText },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/reports", label: "Reports", icon: FileBarChart },
];
const adminOnly = [
  { href: "/team", label: "Team & access", icon: Users },
  { href: "/categories", label: "Categories", icon: Tags },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ user, children }: { user: SessionUser; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const online = useOnline();

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }

  const link = (item: (typeof main)[number]) => (
    <Link
      key={item.href}
      href={item.href}
      aria-current={isActive(pathname, item.href) ? "page" : undefined}
      className={cx(
        "relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm",
        isActive(pathname, item.href)
          ? "bg-white/12 font-semibold text-white before:absolute before:top-2.5 before:bottom-2.5 before:-left-4 before:w-1 before:rounded-r before:bg-accent"
          : "text-white/75 hover:bg-white/8 hover:text-white",
      )}
    >
      <item.icon className="size-4" aria-hidden />
      {item.label}
    </Link>
  );

  return (
    <div className="flex min-h-dvh">
      {/* The aside paints the navy all the way down; the nav inside stays in view while the page scrolls. */}
      <aside className="hidden w-60 shrink-0 bg-navy lg:block">
      <nav aria-label="Main" className="sticky top-0 flex h-dvh flex-col gap-1 p-4 text-white">
        <div className="flex items-center gap-2.5 px-2 pb-5">
          <AppMark size="sm" />
          <span className="text-[15px] font-bold">Team Expenses</span>
        </div>
        {main.map(link)}
        {user.role === "admin" && (
          <>
            <p className="px-3 pt-5 pb-1 text-xs font-medium text-white/50">Admin only</p>
            {adminOnly.map(link)}
          </>
        )}
        <div className="flex-1" />
        <div className="flex items-center gap-2.5 rounded-xl border border-white/15 p-3">
          <div className="grid size-8 place-items-center rounded-full bg-white/15"><UserRound className="size-4" aria-hidden /></div>
          <Link href="/account" className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="text-xs text-white/60 capitalize">{user.role}</p>
          </Link>
          <button onClick={signOut} aria-label="Sign out" className="grid size-11 place-items-center rounded-lg text-white/75 hover:bg-white/10 hover:text-white"><LogOut className="size-4" aria-hidden /></button>
        </div>
      </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {!online && (
          <div role="status" className="sticky top-0 z-10 bg-navy px-4 py-2 text-center text-xs font-medium text-white">
            You&apos;re offline. You can look around, but loading and saving need a connection.
          </div>
        )}
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:pt-8 lg:pb-10">{children}</main>
      </div>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex h-[72px] items-center justify-around border-t border-line bg-white px-2 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <BottomLink href="/" label="Home" icon={LayoutDashboard} active={isActive(pathname, "/")} />
        <BottomLink href="/transactions" label="Entries" icon={ReceiptText} active={isActive(pathname, "/transactions") && pathname !== "/transactions/new"} />
        <Link href="/transactions/new" aria-label="Add entry" className="-mt-6 grid size-14 place-items-center rounded-full border border-accent-edge bg-accent text-ink shadow-lg shadow-black/20 active:bg-accent-dark">
          <Plus className="size-6" aria-hidden />
        </Link>
        <BottomLink href="/reports" label="Reports" icon={FileBarChart} active={isActive(pathname, "/reports")} />
        <BottomLink href="/account" label="Account" icon={UserRound} active={["/account", "/projects", "/team", "/categories"].some((h) => isActive(pathname, h))} />
      </nav>
    </div>
  );
}

function BottomLink({ href, label, icon: Icon, active }: { href: string; label: string; icon: typeof Plus; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cx("flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 text-[11px]", active ? "font-bold text-brand" : "text-muted")}>
      <Icon className="size-5" aria-hidden />
      {label}
    </Link>
  );
}
