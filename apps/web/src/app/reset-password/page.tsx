import type { Metadata } from "next";
import { ResetPasswordForm } from "./reset-form";

// The link carries a one-time token: keep it out of Referer headers.
export const metadata: Metadata = { title: "Set a new password", referrer: "no-referrer" };

export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
