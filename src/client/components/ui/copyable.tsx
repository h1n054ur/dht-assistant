import { CheckIcon, ClipboardIcon } from "@heroicons/react/20/solid";
import { useEffect, useState } from "react";
import { m } from "@/client/paraglide/messages.js";

/**
 * A value shown verbatim with a button to copy it.
 *
 * Used where a destructive action asks the person to confirm by typing a name.
 * The typing is the safety check -- it forces them to read what they are about
 * to destroy -- but making them transcribe it is friction with no extra safety,
 * so the value is one click away from the clipboard.
 */
export function Copyable({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access can be refused (permissions, insecure context). The
      // value is selectable on screen, so this is a lost convenience rather
      // than a dead end -- and silently doing nothing is better than an error
      // about a feature the person did not ask for.
    }
  };

  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-canvas px-3 py-2">
      <code className="flex-1 truncate font-mono text-sm text-ink">{value}</code>
      <button
        type="button"
        onClick={() => void copy()}
        className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-ink-muted hover:bg-surface-raised hover:text-ink"
        aria-label={m.action_copy()}
      >
        {copied ? (
          <>
            <CheckIcon aria-hidden="true" className="size-3.5 text-accent" />
            {m.action_copied()}
          </>
        ) : (
          <>
            <ClipboardIcon aria-hidden="true" className="size-3.5" />
            {m.action_copy()}
          </>
        )}
      </button>
    </div>
  );
}
