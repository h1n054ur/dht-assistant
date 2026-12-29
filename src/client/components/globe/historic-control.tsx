import { PHOTOREAL, SHEETS, type GroundChoice } from "@/shared/sheets";
import { m } from "@/client/paraglide/messages.js";
import { sheetLicence } from "./historic-imagery";

/**
 * Which sheet, and how much of it.
 *
 * A switch would be the obvious control and the wrong one. The question a
 * reader has is not "old map or new map" but "where is this, and what was
 * there" -- and answering it means seeing both at once, one through the other.
 * A fade is the control for that, and it is what every GIS has used for a
 * historical overlay since they were sheets of acetate over a light table.
 *
 * Grouped because the twenty-four sheets answer three different questions.
 * The surveys are evidence about the period the records come from. The aerial
 * series is what became of a place afterwards -- a probation station is still
 * legible from the air in 1946 and is often a paddock by 2024. The rest is
 * modern reference, for finding your bearings.
 *
 * The credit is not decoration. These are somebody else's work, published by
 * the Tasmanian government, and they say so wherever they are drawn.
 */
const GROUPS = [
  { key: "survey" as const, label: () => m.sheet_group_survey() },
  { key: "aerial" as const, label: () => m.sheet_group_aerial() },
  { key: "reference" as const, label: () => m.sheet_group_reference() },
];

export function HistoricControl({
  sheet,
  opacity,
  onSheet,
  onOpacity,
  photorealState,
}: {
  sheet: GroundChoice | null;
  opacity: number;
  onSheet: (next: GroundChoice | null) => void;
  onOpacity: (next: number) => void;
  /** "ready", "asking" while the grant is in flight, "spent" once refused. */
  photorealState: "ready" | "asking" | "spent";
}) {
  const chosen = SHEETS.find((candidate) => candidate.id === sheet);
  const licence = chosen && sheetLicence(chosen.id);
  const isPhotoreal = sheet === PHOTOREAL;

  return (
    <div className="border-border bg-surface/95 pointer-events-auto w-64 rounded-md border p-2.5 shadow-sm backdrop-blur">
      <label className="text-ink-muted block text-[10px] font-semibold uppercase tracking-wide">
        {m.sheet_label()}
      </label>

      <select
        data-testid="sheet"
        value={sheet ?? ""}
        onChange={(e) => onSheet((e.target.value || null) as GroundChoice | null)}
        className="border-border bg-surface text-ink mt-1 w-full rounded border px-1.5 py-1 text-xs"
      >
        <option value="">{m.sheet_none()}</option>
        {GROUPS.map((group) => (
          <optgroup key={group.key} label={group.label()}>
            {SHEETS.filter((candidate) => candidate.group === group.key).map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.label}
              </option>
            ))}
            {/* The only ground here fetched from outside, so it sits last. */}
            {group.key === "reference" ? (
              <option value={PHOTOREAL}>{m.photoreal_label()}</option>
            ) : null}
          </optgroup>
        ))}
      </select>

      {chosen && licence ? (
        <>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => onOpacity(Number(e.target.value))}
            aria-label={m.sheet_opacity()}
            className="accent-accent mt-2 w-full"
          />
          <p className="text-ink mt-1 text-xs leading-4">
            {chosen.note ? `${chosen.note} ` : ""}
            {m.sheet_credit()}{" "}
            <a className="whitespace-nowrap underline" href={licence.url} target="_blank" rel="noreferrer">
              {licence.name}
            </a>
          </p>
        </>
      ) : null}

      {/*
        No fade for the photorealistic globe: it is a mesh replacing the
        ground, not a sheet drawn over it, so there is nothing to see through.
        What it does need is to say where it comes from -- it is the only thing
        in this atlas a reader's browser fetches from anybody but us.
      */}
      {isPhotoreal ? (
        <p className="text-ink-muted mt-1.5 text-[10px] leading-tight">
          {photorealState === "spent"
            ? m.photoreal_spent()
            : photorealState === "asking"
              ? m.photoreal_asking()
              : m.photoreal_note()}
        </p>
      ) : null}

    </div>
  );
}
