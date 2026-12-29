import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  TransitionChild,
} from "@headlessui/react";
import { MapIcon, TableCellsIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ComponentType, SVGProps } from "react";
import { api } from "@/client/lib/api";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

interface NavItem {
  to: string;
  label: () => string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Whether the navigation item can be opened. */
  ready: boolean;
}

/**
 * There is one view.
 *
 * The timeline and the network were separate pages, which split a single
 * question across three routes. Everything here is geographic and shares one
 * time window and one filter set: the timeline is the scrubber at the foot of
 * the screen, and the network is an overlay on the map. They are layers, not
 * destinations.
 */
const NAV: NavItem[] = [
  { to: "/", label: m.nav_overview, icon: MapIcon, ready: true },
  // The corpus as an ordered list. The map cannot show an ordering, which is
  // what makes this complementary rather than a second way to do the same
  // thing.
  { to: "/browse", label: m.nav_browse, icon: TableCellsIcon, ready: true },
];


const linkClass =
  "group flex gap-x-3 rounded-md p-2 text-sm font-semibold text-ink-muted hover:bg-surface-raised hover:text-ink aria-[current=page]:bg-surface-raised aria-[current=page]:text-ink";

function NavList() {
  return (
    <nav className="flex flex-1 flex-col">
      <ul role="list" className="flex flex-1 flex-col gap-1">
        {NAV.map((item) => (
          <li key={item.to}>
            {item.ready ? (
              <Link to={item.to} search={true} className={linkClass}>
                <item.icon aria-hidden="true" className="size-5 shrink-0" />
                {item.label()}
              </Link>
            ) : (
              <span
                className={`${linkClass} cursor-not-allowed opacity-50`}
                title={m.coming_soon()}
              >
                <item.icon aria-hidden="true" className="size-5 shrink-0" />
                {item.label()}
                <span className="sr-only"> — {m.coming_soon()}</span>
              </span>
            )}
          </li>
        ))}
      </ul>

    </nav>
  );
}

function SidebarBody() {
  return (
    <div className="flex grow flex-col gap-y-5 overflow-y-auto border-e border-border bg-surface px-6 pb-4">
      <div className="flex h-16 shrink-0 items-center">
        <span className="font-serif text-base font-semibold text-ink">
          {m.app_name()}
        </span>
      </div>
      <NavList />
    </div>
  );
}

export function AppSidebar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <>
      {/* Off-canvas on small screens. */}
      <Dialog open={open} onClose={onClose} className="relative z-50 lg:hidden">
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-ink/60 transition-opacity duration-300 data-closed:opacity-0"
        />
        <div className="fixed inset-0 flex">
          <DialogPanel
            transition
            className="relative me-16 flex w-full max-w-xs flex-1 transition duration-300 data-closed:-translate-x-full"
          >
            <TransitionChild>
              <div className="absolute top-0 left-full flex w-16 justify-center pt-5 duration-300 data-closed:opacity-0">
                <button type="button" onClick={onClose} className="-m-2.5 p-2.5">
                  <span className="sr-only">{m.open_main_menu()}</span>
                  <XMarkIcon aria-hidden="true" className="size-6 text-white" />
                </button>
              </div>
            </TransitionChild>
            <SidebarBody />
          </DialogPanel>
        </div>
      </Dialog>

      {/* Static on desktop. */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:z-40 lg:flex lg:w-60 lg:flex-col">
        <SidebarBody />
      </div>
    </>
  );
}
