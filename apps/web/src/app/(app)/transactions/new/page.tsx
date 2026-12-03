"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Card, PageHeader, Spinner } from "@/components/ui";
import { EntryForm } from "@/components/entry-form";

export default function NewEntryPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <NewEntry />
    </Suspense>
  );
}

function NewEntry() {
  const params = useSearchParams();
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <PageHeader title="New entry" subtitle="An expense (debit) or a payment received from the client (credit)" />
      <Card className="p-5 sm:p-6">
        <EntryForm defaultProjectId={params.get("project") ?? undefined} />
      </Card>
      <p className="text-center text-xs text-muted">Receipt photos come with the next update.</p>
    </div>
  );
}
