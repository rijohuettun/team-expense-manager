import type { Metadata } from "next";
import { AppMark, AuthScreen } from "@/components/auth-screen";

export const metadata: Metadata = { title: "Offline" };

/** Shown by the service worker when a page is opened with no connection and no saved copy. */
export default function OfflinePage() {
  return (
    <AuthScreen centered>
      <AppMark />
      <h1 className="text-xl font-bold">You&apos;re offline</h1>
      <p className="text-sm text-muted">
        Team Expenses needs a connection to load and save entries. Check mobile data or Wi-Fi, then try again.
      </p>
      <a href="/" className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark">Try again</a>
    </AuthScreen>
  );
}
