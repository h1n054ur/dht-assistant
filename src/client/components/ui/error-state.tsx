import { m } from "@/client/paraglide/messages.js";
import { Button } from "./button";

export function ErrorState({ reset }: { reset: () => void }) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-prose flex-col items-start gap-3 rounded-lg border border-border bg-surface p-6"
    >
      <h2 className="text-lg font-semibold text-ink">{m.error_title()}</h2>
      <p className="text-sm text-ink-muted">{m.error_body()}</p>
      <Button onClick={reset}>{m.error_retry()}</Button>
    </div>
  );
}
