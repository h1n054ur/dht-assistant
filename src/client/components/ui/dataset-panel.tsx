import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpTrayIcon, TableCellsIcon } from "@heroicons/react/24/outline";
import { useRef, useState } from "react";
import { DatasetMapping } from "@/client/components/ui/dataset-mapping";
import { m } from "@/client/paraglide/messages.js";

/**
 * A workspace's data, and how to replace it.
 *
 * Loading data used to mean a shell on the machine running Compose, which made
 * separate research workspaces real in the database and imaginary in practice.
 *
 * What an upload does **not** do yet is put the file on the map: that needs a
 * column mapping somebody can check, and guessing it would be worse than not
 * doing it. So the panel is careful to say what it has done -- taken the file,
 * proved what is in it, recorded it as a version -- rather than implying more.
 */

interface Summary {
  datasetId: string;
  name: string;
  filename: string;
  rows: number;
  columns: string[];
  bytes: number;
  duplicate: boolean;
}

export function DatasetPanel({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The dataset being mapped, if any. Upload leads straight into it. */
  const [mapping, setMapping] = useState<string | null>(null);

  const datasets = useQuery({
    queryKey: ["workspace", "datasets"],
    queryFn: async () => {
      const response = await fetch("/api/workspace/datasets");
      if (!response.ok) throw new Error("datasets failed");
      return (await response.json()) as {
        datasets: Array<{
          id: string; name: string; versions: number;
          rows: number | null; filename: string | null; updatedAt: string | null;
        }>;
      };
    },
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      // A dataset is identified by its name, so re-uploading under the same
      // name adds a version rather than creating a second dataset.
      form.append("name", file.name.replace(/\.csv$/i, ""));
      const response = await fetch("/api/workspace/datasets", {
        method: "POST",
        body: form,
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.message ?? "Upload failed.");
      return json as Summary;
    },
    onSuccess: (result) => {
      setSummary(result);
      setFailed(null);
      // Straight into mapping: a file that is stored and never mapped is not
      // on the map, and leaving that as a second deliberate step is how it
      // gets forgotten.
      setMapping(result.datasetId);
      void queryClient.invalidateQueries({ queryKey: ["workspace", "datasets"] });
    },
    onError: (error: Error) => {
      setFailed(error.message);
      setSummary(null);
    },
  });

  const number = new Intl.NumberFormat();

  if (mapping) {
    return <DatasetMapping datasetId={mapping} onDone={() => setMapping(null)} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <div>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              // Cleared so choosing the same file twice still fires a change.
              event.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm text-ink hover:bg-accent/10 disabled:opacity-50"
          >
            <ArrowUpTrayIcon aria-hidden="true" className="size-4" />
            {upload.isPending ? m.dataset_uploading() : m.dataset_upload()}
          </button>
          <p className="mt-1.5 text-xs text-ink-muted">{m.dataset_upload_hint()}</p>
        </div>
      ) : (
        <p className="text-xs text-ink-muted">{m.workspace_manage_denied()}</p>
      )}

      {failed ? (
        <p role="alert" className="text-sm text-danger">{failed}</p>
      ) : null}

      {summary ? (
        <div className="rounded-md border border-border bg-surface-raised p-3">
          <p className="text-sm text-ink">
            {summary.duplicate
              ? m.dataset_unchanged({ name: summary.name })
              : m.dataset_received({ name: summary.name })}
          </p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <span className="flex gap-1.5">
              <dt className="text-ink-muted">{m.dataset_rows()}</dt>
              <dd className="font-mono tabular-nums text-ink">
                {number.format(summary.rows)}
              </dd>
            </span>
            <span className="flex gap-1.5">
              <dt className="text-ink-muted">{m.dataset_columns()}</dt>
              <dd className="font-mono tabular-nums text-ink">{summary.columns.length}</dd>
            </span>
          </dl>
          {/* What was read, so a mis-parsed file is visible immediately rather
              than after it has been trusted. */}
          <p className="mt-2 truncate font-mono text-[11px] text-ink-muted">
            {summary.columns.slice(0, 6).join(", ")}
            {summary.columns.length > 6 ? " …" : ""}
          </p>
          <p className="mt-2 text-xs text-ink-muted">{m.dataset_not_live()}</p>
        </div>
      ) : null}

      <div>
        <h3 className="text-xs font-semibold tracking-wide text-ink uppercase">
          {m.dataset_in_workspace()}
        </h3>
        {datasets.data?.datasets.length ? (
          <ul className="mt-1 divide-y divide-border">
            {datasets.data.datasets.map((set) => (
              <li key={set.id} className="flex items-center gap-3 py-2">
                <TableCellsIcon aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{set.name}</p>
                  <p className="truncate text-xs text-ink-muted">
                    {set.rows === null ? "—" : m.dataset_rows_count({ rows: number.format(set.rows) })}
                    {" · "}
                    {m.dataset_versions({ versions: set.versions })}
                  </p>
                </div>
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => setMapping(set.id)}
                    className="shrink-0 rounded-md border border-border px-2 py-0.5 text-xs text-ink hover:bg-accent/10"
                  >
                    {m.dataset_map()}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-ink-muted">{m.dataset_none()}</p>
        )}
      </div>
    </div>
  );
}
