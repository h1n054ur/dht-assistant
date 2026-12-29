import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { Spinner } from "@/client/components/ui/spinner";
import { m } from "@/client/paraglide/messages.js";

/**
 * Saying what each column is, before anything is read from it.
 *
 * A CSV of unnamed columns is a file. Which one holds a date is not a thing to
 * guess silently, so the server proposes a mapping from the column names and
 * this shows it beside three real rows -- because a mapping is checked against
 * values, not against headings. "column 12" tells you nothing; "3 March 1841"
 * tells you everything.
 */

/** Human labels for what the atlas can read. Order is the reading order. */
const FIELD_LABEL: Record<string, () => string> = {
  personId: () => m.field_person_id(),
  personName: () => m.field_person_name(),
  date: () => m.field_date(),
  year: () => m.field_year(),
  placeName: () => m.field_place(),
  lat: () => m.field_lat(),
  lon: () => m.field_lon(),
  districtName: () => m.field_district(),
  officialName: () => m.field_official(),
  description: () => m.field_description(),
  sourceRef: () => m.field_source(),
};

interface Outcome {
  imported: number;
  quarantined: number;
  diff: { previousRows: number | null; added: number | null; removed: number | null };
  errors: Array<{ rowNumber: number; column: string; value: string | null; reason: string }>;
}

export function DatasetMapping({
  datasetId,
  onDone,
}: {
  datasetId: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const shape = useQuery({
    queryKey: ["workspace", "datasets", datasetId, "mapping"],
    queryFn: async () => {
      const response = await fetch(`/api/workspace/datasets/${datasetId}/mapping`);
      if (!response.ok) throw new Error("mapping failed");
      return (await response.json()) as {
        columns: string[];
        fields: string[];
        kind: string;
        kinds: string[];
        mapping: Record<string, string>;
        proposed: boolean;
        sample: string[][];
      };
    },
  });

  // Seed the form from the server's proposal once, then leave it alone: it is
  // the reader's to edit from that point.
  useEffect(() => {
    if (shape.data && Object.keys(mapping).length === 0) setMapping(shape.data.mapping);
    if (shape.data && kind === null) setKind(shape.data.kind);
  }, [shape.data, mapping, kind]);

  const run = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/workspace/datasets/${datasetId}/import`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mapping, kind: kind ?? "event" }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.message ?? "Import failed.");
      return json as Outcome;
    },
    onSuccess: (result) => {
      setOutcome(result);
      setFailed(null);
      void queryClient.invalidateQueries({ queryKey: ["workspace", "datasets"] });
      void queryClient.invalidateQueries({ queryKey: ["atlas"] });
      void queryClient.invalidateQueries({ queryKey: ["entity"] });
      void queryClient.invalidateQueries({ queryKey: ["search"] });
      void queryClient.invalidateQueries({ queryKey: ["browse"] });
    },
    onError: (error: Error) => setFailed(error.message),
  });

  if (shape.isPending) return <Spinner size="small" label={m.entity_loading()} />;
  if (!shape.data) return <p className="text-sm text-danger">{m.dataset_mapping_failed()}</p>;

  const { columns, fields, sample, proposed } = shape.data;

  /** A column's first non-empty value, so a mapping is checked against data. */
  const example = (column: string) => {
    const at = columns.indexOf(column);
    if (at < 0) return null;
    for (const row of sample) {
      const value = (row[at] ?? "").trim();
      if (value) return value.length > 28 ? `${value.slice(0, 27)}…` : value;
    }
    return null;
  };

  const number = new Intl.NumberFormat();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-xs font-semibold tracking-wide text-ink uppercase">
          {m.dataset_mapping()}
        </h3>
        <p className="mt-0.5 text-xs text-ink-muted">
          {proposed ? m.dataset_mapping_proposed() : m.dataset_mapping_saved()}
        </p>
      </div>

      {/*
        What the file is, before what its columns are. A record arrives as
        several related files and they do not mean the same thing: only events
        belong on the map, and counting a list of people as offences would put
        a false number in the header.
      */}
      <label className="flex items-center gap-3 text-sm text-ink">
        <span className="w-28 shrink-0">{m.dataset_kind()}</span>
        <select
          value={kind ?? shape.data.kind}
          onChange={(event) => setKind(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-border bg-canvas px-2 py-1 text-sm text-ink outline-none focus:border-accent"
        >
          {shape.data.kinds.map((option) => (
            <option key={option} value={option}>{kindLabel(option)}</option>
          ))}
        </select>
      </label>

      <ul className="flex flex-col divide-y divide-border">
        {fields.map((field) => {
          const chosen = mapping[field] ?? "";
          const value = chosen ? example(chosen) : null;
          return (
            <li key={field} className="flex items-center gap-3 py-1.5">
              <span className="w-28 shrink-0 text-sm text-ink">
                {FIELD_LABEL[field]?.() ?? field}
              </span>
              <select
                value={chosen}
                aria-label={FIELD_LABEL[field]?.() ?? field}
                onChange={(event) =>
                  setMapping((prev) => {
                    const next = { ...prev };
                    if (event.target.value) next[field] = event.target.value;
                    else delete next[field];
                    return next;
                  })
                }
                className="min-w-0 flex-1 rounded-md border border-border bg-canvas px-2 py-1 text-sm text-ink outline-none focus:border-accent"
              >
                <option value="">{m.dataset_column_none()}</option>
                {columns.map((column) => (
                  <option key={column} value={column}>{column}</option>
                ))}
              </select>
              {/* The value, not the heading. This is what makes a wrong
                  mapping obvious rather than plausible. */}
              <span className="w-32 shrink-0 truncate text-end font-mono text-[11px] text-ink-muted">
                {value ?? ""}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={run.isPending}
          onClick={() => run.mutate()}
          className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
        >
          {run.isPending ? m.dataset_importing() : m.dataset_import()}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="text-sm text-ink-muted hover:text-ink"
        >
          {m.action_cancel()}
        </button>
      </div>

      {failed ? <p role="alert" className="text-sm text-danger">{failed}</p> : null}

      {outcome ? (
        <div className="rounded-md border border-border bg-surface-raised p-3">
          <p className="text-sm text-ink">
            {m.dataset_imported({ rows: number.format(outcome.imported) })}
          </p>

          {/* What changed against the previous version, before it is trusted. */}
          {outcome.diff.previousRows !== null ? (
            <p className="mt-1 text-xs text-ink-muted">
              {m.dataset_diff({
                previous: number.format(outcome.diff.previousRows),
                added: number.format(outcome.diff.added ?? 0),
                removed: number.format(outcome.diff.removed ?? 0),
              })}
            </p>
          ) : null}

          {outcome.quarantined > 0 ? (
            <>
              <p className="mt-2 text-xs text-ink-muted">
                {m.dataset_quarantined({ cells: number.format(outcome.quarantined) })}
              </p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {outcome.errors.slice(0, 5).map((error, index) => (
                  <li key={index} className="font-mono text-[11px] text-ink-muted">
                    {m.dataset_error_row({ row: error.rowNumber })} {error.column}
                    {error.value ? ` = “${error.value}”` : ""} — {error.reason}
                  </li>
                ))}
              </ul>
              <a
                href={`/api/workspace/datasets/${datasetId}/errors.csv`}
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
              >
                <ArrowDownTrayIcon aria-hidden="true" className="size-3.5" />
                {m.dataset_error_csv()}
              </a>
            </>
          ) : null}

          <button
            type="button"
            onClick={onDone}
            className="mt-3 rounded-md border border-border px-2.5 py-1 text-sm text-ink hover:bg-accent/10"
          >
            {m.action_done()}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function kindLabel(kind: string) {
  return kind === "person" ? m.kind_file_people()
    : kind === "official" ? m.kind_file_officials()
    : m.kind_file_events();
}
