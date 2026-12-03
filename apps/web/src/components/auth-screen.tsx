import type { ReactNode } from "react";

/** The app mark: hi-vis amber tile with the initials. */
export function AppMark({ size = "lg" }: { size?: "sm" | "lg" }) {
  return (
    <div
      aria-hidden
      className={
        size === "lg"
          ? "grid size-14 place-items-center rounded-2xl border border-accent-edge bg-accent text-lg font-bold text-ink"
          : "grid size-8 place-items-center rounded-lg border border-accent-edge bg-accent text-xs font-bold text-ink"
      }
    >
      TE
    </div>
  );
}

/** Sign-in, password and offline screens: a white card on blueprint paper. No hooks, so server pages can use it too. */
export function AuthScreen({ children, centered }: { children: ReactNode; centered?: boolean }) {
  return (
    <main className="blueprint flex min-h-dvh items-center justify-center px-4 py-10">
      <div
        className={`flex w-full max-w-sm flex-col gap-6 rounded-2xl bg-white p-6 shadow-xl shadow-black/20 sm:p-8 ${centered ? "items-center text-center" : ""}`}
      >
        {children}
      </div>
    </main>
  );
}
