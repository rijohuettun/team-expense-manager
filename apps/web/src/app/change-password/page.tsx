"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@tem/shared";
import { api, errorMessage } from "@/lib/api";
import { keys, useMe } from "@/lib/hooks";
import { Alert, Button, Field, Input, Spinner } from "@/components/ui";
import { AppMark, AuthScreen } from "@/components/auth-screen";

export default function ChangePasswordPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me.isPending) return <Spinner />;
  const forced = me.data?.mustChangePassword;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get("newPassword"));
    if (newPassword !== String(f.get("confirm"))) {
      setError("The two new passwords don't match");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: SessionUser }>("/auth/change-password", {
        method: "POST",
        body: { currentPassword: String(f.get("currentPassword")), newPassword },
      });
      qc.setQueryData(keys.me, user);
      router.replace("/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthScreen>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">{forced ? "Set your own password" : "Change password"}</h1>
        <p className="text-sm text-muted">
          {forced
            ? "You signed in with a temporary password. Choose a new one to continue."
            : "Your other devices will be signed out."}
        </p>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label={forced ? "Temporary password" : "Current password"}>
          {(id) => <Input id={id} name="currentPassword" type="password" autoComplete="current-password" required />}
        </Field>
        <Field label="New password" hint="At least 12 characters. Three or four random words work well, e.g. lantern-quill-fjord-48. Not your name or a password you use elsewhere">
          {(id) => <Input id={id} name="newPassword" type="password" autoComplete="new-password" minLength={12} required />}
        </Field>
        <Field label="Repeat new password">
          {(id) => <Input id={id} name="confirm" type="password" autoComplete="new-password" minLength={12} required />}
        </Field>
        <Button type="submit" loading={busy} className="mt-1 min-h-12 text-base">Save password</Button>
        {!forced && <Link href="/account" className="flex min-h-11 items-center justify-center text-sm text-brand underline">Cancel</Link>}
      </form>
    </AuthScreen>
  );
}
