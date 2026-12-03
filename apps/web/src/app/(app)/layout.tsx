"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ApiRequestError } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { AppShell } from "@/components/app-shell";
import { Button, Spinner } from "@/components/ui";

export default function AppLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const me = useMe();

  useEffect(() => {
    if (me.error instanceof ApiRequestError && me.error.status === 401) router.replace("/login");
    if (me.data?.mustChangePassword) router.replace("/change-password");
  }, [me.error, me.data, router]);

  const signedOut = me.error instanceof ApiRequestError && me.error.status === 401;
  if (me.isError && !signedOut && !me.data) {
    // Offline, or the server can't be reached: say so instead of spinning forever.
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-xl font-bold">Can&apos;t reach Team Expenses</h1>
        <p className="text-sm text-muted">Check mobile data or Wi-Fi. Nothing is lost; try again once you&apos;re connected.</p>
        <Button onClick={() => void me.refetch()} loading={me.isFetching}>Try again</Button>
      </main>
    );
  }
  if (!me.data || me.data.mustChangePassword) return <Spinner />;
  return <AppShell user={me.data}>{children}</AppShell>;
}
