import { CheckIcon, DocumentTextIcon } from "@heroicons/react/20/solid";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Copyable } from "@/client/components/ui/copyable";
import { Modal } from "@/client/components/ui/modal";
import { api } from "@/client/lib/api";
import { Spinner } from "@/client/components/ui/spinner";
import { m } from "@/client/paraglide/messages.js";
import type { RecordFilters } from "./record-drawer";

/**
 * Cite this view.
 *
 * The dataset version is in the string because a citation to "the current
 * site" can change silently when an uploaded dataset is corrected.
 */
export function CiteButton({ filters }: { filters: RecordFilters }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const citation = useQuery({
    enabled: open,
    queryKey: ["atlas", "citation", filters],
    queryFn: async () => {
      const response = await api.atlas.citation.$get({ query: filters });
      if (!response.ok) throw new Error("citation failed");
      return response.json();
    },
  });

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const params = new URLSearchParams({ from: filters.from, to: filters.to });
  for (const key of ["district", "magistrate", "convict"] as const) {
    for (const value of filters[key]) params.append(key, value);
  }
  const exportHref = `/api/atlas/export.csv?${params}`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
      >
        <DocumentTextIcon aria-hidden="true" className="size-3.5" />
        {m.cite_this()}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={m.cite_this()}
        footer={
          <>
            <a
              href={exportHref}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-raised"
            >
              {m.export_csv()}
            </a>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-90"
            >
              {m.records_close()}
            </button>
          </>
        }
      >
        {citation.isError ? (
          <p className="text-sm text-danger">{m.atlas_failed()}</p>
        ) : !citation.data ? (
          <Spinner size="small" label={m.atlas_loading()} />
        ) : (
          <>
            <Copyable value={citation.data.citation} />
            <p className="mt-3 text-xs text-ink-muted">
              {m.cite_copied()}
              {copied ? (
                <CheckIcon aria-hidden="true" className="ms-1 inline size-3 text-accent" />
              ) : null}
            </p>
          </>
        )}
      </Modal>
    </>
  );
}
