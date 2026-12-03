"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, errorMessage } from "@/lib/api";
import { useAuthOptions } from "@/lib/hooks";
import { Alert, Button, Field, Input, Spinner } from "@/components/ui";

export default function ForgotPasswordPage() {
  const options = useAuthOptions();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/forgot-password", { method: "POST", body: { email } });
      setSentTo(email);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (options.isPending) return <Spinner />;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6 py-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">Forgot password</h1>
        <p className="text-sm text-muted">
          {options.data?.passwordResetByEmail
            ? "Enter the email you sign in with. We'll send a link to set a new password."
            : "Email resets aren't set up for this company. Ask your admin to reset your password; they'll give you a temporary one."}
        </p>
      </div>
      {options.data?.passwordResetByEmail &&
        (sentTo ? (
          <div className="flex flex-col gap-3">
            <Alert tone="success">If {sentTo} has an account, a reset link is on its way. It works once, for 30 minutes.</Alert>
            <p className="text-sm text-muted">No email after a few minutes? Check spam, or ask your admin.</p>
            <Button variant="secondary" onClick={() => setSentTo(null)}>Use a different email</Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Email">{(id) => <Input id={id} name="email" type="email" autoComplete="email" inputMode="email" required />}</Field>
            <Button type="submit" loading={busy} className="min-h-12 text-base">Send reset link</Button>
          </form>
        ))}
      <Link href="/login" className="flex min-h-11 items-center justify-center text-sm underline">Back to sign in</Link>
    </main>
  );
}
