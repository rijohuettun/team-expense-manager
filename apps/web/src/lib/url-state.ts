"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback } from "react";

/**
 * Filters live in the URL so a filtered view can be bookmarked or shared.
 * Uses history.replaceState, which Next.js syncs into useSearchParams, so the address bar
 * changes at once: two quick changes in a row (project, then month) can't overwrite each other.
 */
export function useUrlState() {
  const params = useSearchParams();
  const pathname = usePathname();
  const get = useCallback((key: string, fallback = "") => params.get(key) ?? fallback, [params]);
  const set = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      const qs = next.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname],
  );
  return { get, set };
}
