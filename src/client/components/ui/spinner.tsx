/**
 * Work in progress, shown as motion rather than as a sentence.
 *
 * A line of text saying "Loading the atlas…" is indistinguishable from a
 * paragraph that failed to finish; motion is what reads as "still happening".
 *
 * The label is announced to screen readers and never shown. It was revealed
 * under reduced motion, so that a frozen ring still said something -- but that
 * meant anybody with the preference set saw the sentence this replaced. The
 * ring is exempted from the global freeze and turns slowly instead: the
 * preference guards against parallax and large translation, not a
 * twenty-eight pixel circle.
 */
export function Spinner({
  label,
  size = "large",
  className,
}: {
  label: string;
  /** `small` sits inside a panel or a card; `large` owns the screen. */
  size?: "small" | "large";
  className?: string;
}) {
  const small = size === "small";
  return (
    <div
      role="status"
      className={`flex items-center ${
        small ? "gap-2 p-3" : "flex-col gap-3"
      } ${className ?? ""}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        fill="none"
        className={`spinner-ring animate-spin text-accent ${small ? "size-4" : "size-7"}`}
      >
        {/* The track, so the moving arc has something to move against. */}
        <circle
          cx="16"
          cy="16"
          r="13"
          stroke="currentColor"
          strokeWidth="3"
          className="opacity-20"
        />
        {/* A quarter turn with a round cap: enough arc to read as rotation,
            little enough to read as incomplete. */}
        <path
          d="M29 16A13 13 0 0 0 16 3"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <span className="spinner-label text-sm text-ink-muted">{label}</span>
    </div>
  );
}
