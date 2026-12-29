/**
 * Loading placeholder shaped like the content it replaces. Deliberately not a
 * spinner over blank space: the shell should not move once data lands.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-surface-raised ${className ?? ""}`}
    />
  );
}
