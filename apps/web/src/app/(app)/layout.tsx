"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ApiRequestError } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { AppShell } from "@/components/app-shell";
import { Spinner } from "@/components/ui";

export default function AppLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const me = useMe();

  useEffect(() => {
    if (me.error instanceof ApiRequestError && me.error.status === 401) router.replace("/login");
    if (me.data?.mustChangePassword) router.replace("/change-password");
  }, [me.error, me.data, router]);

  if (!me.data || me.data.mustChangePassword) return <Spinner />;
  return <AppShell user={me.data}>{children}</AppShell>;
}
