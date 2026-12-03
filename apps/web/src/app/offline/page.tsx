import type { Metadata } from "next";

export const metadata: Metadata = { title: "Offline" };

/** Shown by the service worker when a page is opened with no connection and no saved copy. */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-ink text-lg font-bold text-white">TE</div>
      <h1 className="text-xl font-bold">You&apos;re offline</h1>
      <p className="text-sm text-muted">
        Team Expenses needs a connection to load and save entries. Check mobile data or Wi-Fi, then try again.
      </p>
      <a href="/" className="inline-flex min-h-11 items-center rounded-lg bg-ink px-4 text-sm font-semibold text-white">Try again</a>
    </main>
  );
}
