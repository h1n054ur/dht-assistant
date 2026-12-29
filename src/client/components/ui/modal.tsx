import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import type { ReactNode } from "react";

/**
 * A themed modal, following the Tailwind Plus centred-dialog pattern with its
 * palette mapped onto our tokens.
 *
 * Native `window.prompt`, `confirm` and `alert` are never used: they cannot be
 * themed, cannot be translated, look like the browser rather than the
 * application, and on some platforms block the whole tab.
 *
 * Headless UI handles focus trapping, restoring focus on close, Escape, and
 * the aria wiring, so none of that is reimplemented here.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-30">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-ink/40 backdrop-blur-[1px] transition-opacity data-closed:opacity-0 data-enter:duration-200 data-enter:ease-out data-leave:duration-150 data-leave:ease-in"
      />
      <div className="fixed inset-0 z-30 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
          <DialogPanel
            transition
            className="relative w-full transform overflow-hidden rounded-lg border border-border bg-surface p-6 text-start shadow-xl transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-200 data-enter:ease-out data-leave:duration-150 data-leave:ease-in sm:my-8 sm:max-w-md data-closed:sm:translate-y-0 data-closed:sm:scale-95"
          >
            <DialogTitle
              as="h2"
              className="font-serif text-lg font-semibold text-ink"
            >
              {title}
            </DialogTitle>
            {description ? (
              <p className="mt-1 text-sm text-ink-muted">{description}</p>
            ) : null}
            {children ? <div className="mt-4">{children}</div> : null}
            <div className="mt-6 flex justify-end gap-2">{footer}</div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
