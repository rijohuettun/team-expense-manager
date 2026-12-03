"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@tem/shared";
import { api, errorMessage } from "@/lib/api";
import { keys, useAuthOptions, useMe } from "@/lib/hooks";
import { Alert, Button, Field, Input } from "@/components/ui";
import { AppMark, AuthScreen } from "@/components/auth-screen";

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const options = useAuthOptions();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (me.data) router.replace(me.data.mustChangePassword ? "/change-password" : "/");
  }, [me.data, router]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: SessionUser }>("/auth/login", {
        method: "POST",
        body: { email: String(form.get("email")), password: String(form.get("password")) },
      });
      qc.setQueryData(keys.me, user);
      router.replace(user.mustChangePassword ? "/change-password" : "/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthScreen>
      <div className="flex flex-col items-center gap-3 text-center">
        <AppMark />
        <h1 className="text-2xl font-bold">Team Expenses</h1>
        <p className="text-sm text-muted">Sign in to log site expenses and client payments</p>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Email">{(id) => <Input id={id} name="email" type="email" autoComplete="email" required inputMode="email" />}</Field>
        <Field label="Password">{(id) => <Input id={id} name="password" type="password" autoComplete="current-password" required />}</Field>
        <Button type="submit" loading={busy} className="mt-1 min-h-12 text-base">Sign in</Button>
        {options.data?.passwordResetByEmail ? (
          <Link href="/forgot-password" className="flex min-h-11 items-center justify-center text-sm text-brand underline">Forgot password?</Link>
        ) : (
          <p className="text-center text-sm text-muted">Forgot your password? Ask your admin to reset it.</p>
        )}
      </form>
    </AuthScreen>
  );
}
