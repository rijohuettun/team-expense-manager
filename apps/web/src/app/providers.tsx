"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ApiRequestError } from "@/lib/api";
import { PwaSetup } from "@/lib/pwa";

/** Session ended or a temporary password must be replaced: send the person to the right page. */
function handleAuthError(err: unknown) {
  if (!(err instanceof ApiRequestError) || typeof window === "undefined") return;
  const path = window.location.pathname;
  if (err.status === 401 && path !== "/login") window.location.assign("/login");
  if (err.code === "password_change_required" && path !== "/change-password") window.location.assign("/change-password");
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: handleAuthError }),
        mutationCache: new MutationCache({ onError: handleAuthError }),
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: (count, err) => !(err instanceof ApiRequestError && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <PwaSetup />
      {children}
    </QueryClientProvider>
  );
}
