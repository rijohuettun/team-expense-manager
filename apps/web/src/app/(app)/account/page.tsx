"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Download } from "lucide-react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { useInstall } from "@/lib/pwa";
import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { SignedInDevices } from "@/components/devices";

export default function AccountPage() {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const { state: install, install: promptInstall } = useInstall();
  const user = me.data!;
  const links = [
    { href: "/projects", label: "Projects" },
    { href: "/change-password", label: "Change password" },
    ...(user.role === "admin" ? [{ href: "/team", label: "Team & access" }, { href: "/categories", label: "Categories" }] : []),
  ];
  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <PageHeader title="Account" />
      <Card className="flex items-center gap-3 p-5">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{user.name}</p>
          <p className="text-sm text-muted">{user.email}</p>
        </div>
        <Badge tone={user.role === "admin" ? "dark" : "neutral"}>{user.role}</Badge>
      </Card>
      <Card className="divide-y divide-line/60">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="flex min-h-12 items-center px-5 text-sm hover:bg-soft">
            <span className="flex-1">{l.label}</span>
            <ChevronRight className="size-4 text-muted" aria-hidden />
          </Link>
        ))}
      </Card>
      <SignedInDevices />
      <Card className="flex flex-col gap-3 p-5 text-sm text-muted">
        <div>
          <p className="font-semibold text-ink">Install the app</p>
          <p className="pt-1">
            {install === "installed"
              ? "Installed. Open Team Expenses from your home screen or app list."
              : install === "ios"
                ? "On iPhone: open this page in Safari, tap Share, then Add to Home Screen."
                : install === "available"
                  ? "Add Team Expenses to your home screen or desktop. It opens like an app, full screen."
                  : "In Chrome on Android: menu ⋮ → Install app. On iPhone (Safari): Share → Add to Home Screen."}
          </p>
        </div>
        {install === "available" && (
          <Button variant="secondary" onClick={() => void promptInstall()} className="self-start">
            <Download className="size-4" aria-hidden /> Install app
          </Button>
        )}
      </Card>
      <Button variant="secondary" onClick={signOut}>Sign out</Button>
    </div>
  );
}
