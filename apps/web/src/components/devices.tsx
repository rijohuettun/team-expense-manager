"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorSmartphone } from "lucide-react";
import type { DeviceSessionDTO } from "@tem/shared";
import { api, errorMessage } from "@/lib/api";
import { Alert, Button, Card } from "./ui";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Account page: where this person is signed in, with a way to end any of those sign-ins. */
export function SignedInDevices() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ items: DeviceSessionDTO[] }>("/auth/sessions") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["sessions"] });
  const endOne = useMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const endOthers = useMutation({ mutationFn: () => api("/auth/sessions/sign-out-others", { method: "POST", body: {} }), onSuccess: refresh });
  const items = list.data?.items ?? [];
  const others = items.filter((d) => !d.current).length;
  const error = list.error ?? endOne.error ?? endOthers.error;

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <p className="font-semibold">Signed-in devices</p>
        <p className="pt-1 text-sm text-muted">
          If you don't recognise one, sign it out and change your password.
        </p>
      </div>
      {error && <Alert>{errorMessage(error)}</Alert>}
      <ul className="divide-y divide-line/60">
        {items.map((d) => (
          <li key={d.id} className="flex items-center gap-3 py-3">
            <MonitorSmartphone className="size-5 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {d.device}
                {d.current && <span className="ml-2 text-xs font-semibold text-credit">This device</span>}
              </p>
              <p className="text-xs text-muted">
                Last used {when(d.lastSeenAt)}
                {d.ip ? `, from ${d.ip}` : ""}. Signed in {when(d.signedInAt)}.
              </p>
            </div>
            {!d.current && (
              <Button size="sm" variant="secondary" loading={endOne.isPending && endOne.variables === d.id} onClick={() => endOne.mutate(d.id)}>
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others > 0 && (
        <Button variant="secondary" className="self-start" loading={endOthers.isPending} onClick={() => endOthers.mutate()}>
          Sign out other devices ({others})
        </Button>
      )}
    </Card>
  );
}
