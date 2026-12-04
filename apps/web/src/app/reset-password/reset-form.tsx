"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@tem/shared";
import { api, errorMessage } from "@/lib/api";
import { keys } from "@/lib/hooks";
import { Alert, Button, Field, Input, Spinner } from "@/components/ui";
import { AppMark, AuthScreen } from "@/components/auth-screen";

export function ResetPasswordForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newPassword = String(f.get("newPassword"));
    if (newPassword !== String(f.get("confirm"))) {
      setError("The two passwords don't match");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: SessionUser }>("/auth/reset-password", { method: "POST", body: { token, newPassword } });
      qc.setQueryData(keys.me, user);
      router.replace("/");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (token === undefined) return <Spinner />;
  return (
    <AuthScreen>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">Set a new password</h1>
        <p className="text-sm text-muted">You&apos;ll be signed in, and signed out everywhere else.</p>
      </div>
      {!token ? (
        <Alert>This link is incomplete. Open the link from the email again, or ask for a new one.</Alert>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {error && <Alert>{error}</Alert>}
          <Field label="New password" hint="At least 12 characters. Three or four random words work well, e.g. lantern-quill-fjord-48. Not your name or a password you use elsewhere">
            {(id) => <Input id={id} name="newPassword" type="password" autoComplete="new-password" minLength={12} required />}
          </Field>
          <Field label="Repeat new password">
            {(id) => <Input id={id} name="confirm" type="password" autoComplete="new-password" minLength={12} required />}
          </Field>
          <Button type="submit" loading={busy} className="mt-1 min-h-12 text-base">Save and sign in</Button>
        </form>
      )}
      <Link href="/forgot-password" className="flex min-h-11 items-center justify-center text-sm text-brand underline">Ask for a new link</Link>
    </AuthScreen>
  );
}
