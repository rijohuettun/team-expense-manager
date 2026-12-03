"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { Badge, Button, Card, PageHeader } from "@/components/ui";

export default function AccountPage() {
  const me = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const user = me.data!;
  const links = [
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
      <Card className="divide-y divide-zinc-100">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="flex min-h-12 items-center px-5 text-sm hover:bg-soft">
            <span className="flex-1">{l.label}</span>
            <ChevronRight className="size-4 text-muted" aria-hidden />
          </Link>
        ))}
      </Card>
      <Card className="p-5 text-sm text-muted">
        <p className="font-semibold text-ink">Install on your phone</p>
        <p className="pt-1">Android (Chrome): menu ⋮ → Add to Home screen. iPhone (Safari): Share → Add to Home Screen.</p>
      </Card>
      <Button variant="secondary" onClick={signOut}>Sign out</Button>
    </div>
  );
}
