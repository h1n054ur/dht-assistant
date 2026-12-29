import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  ArrowRightStartOnRectangleIcon,
  UserCircleIcon,
  UsersIcon,
} from "@heroicons/react/20/solid";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "@/client/lib/api";
import { signOut, useSession } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";

const itemClass =
  "group flex w-full items-center gap-3 px-3 py-2 text-sm text-ink data-focus:bg-surface-raised data-focus:outline-hidden";

/** Initials rather than a photo: there is no avatar upload and there should not be. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function UserMenu() {
  const { data: session } = useSession();
  // Role comes from the database via /api/me rather than the session, which is
  // cached and can predate a role being granted.
  const me = useQuery({
    queryKey: ["me"],
    enabled: Boolean(session),
    queryFn: async () => {
      const response = await api.me.$get();
      if (!response.ok) throw new Error("me failed");
      return response.json();
    },
    staleTime: 5 * 60_000,
  });

  if (!session) return null;
  const isAdmin = me.data?.role === "admin";

  return (
    <Menu as="div" className="relative inline-block text-start">
      <MenuButton
        aria-label={session.user.email}
        className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
      >
        {initials(session.user.name) || (
          <UserCircleIcon aria-hidden="true" className="size-5" />
        )}
      </MenuButton>

      <MenuItems
        transition
        className="absolute end-0 z-20 mt-2 w-56 origin-top-right overflow-hidden rounded-md border border-border bg-surface shadow-lg transition focus:outline-hidden data-closed:scale-95 data-closed:transform data-closed:opacity-0 data-enter:duration-100 data-enter:ease-out data-leave:duration-75 data-leave:ease-in"
      >
        <div className="border-b border-border px-3 py-2">
          <p className="truncate text-sm font-medium text-ink">
            {session.user.name}
          </p>
          <p className="truncate text-xs text-ink-muted">{session.user.email}</p>
        </div>

        <MenuItem>
          <Link to="/account" search={true} className={itemClass}>
            <UserCircleIcon aria-hidden="true" className="size-4 text-ink-muted" />
            {m.nav_account()}
          </Link>
        </MenuItem>

        {isAdmin ? (
          <MenuItem>
            <Link to="/users" search={true} className={itemClass}>
              <UsersIcon aria-hidden="true" className="size-4 text-ink-muted" />
              {m.nav_manage()}
            </Link>
          </MenuItem>
        ) : null}

        <MenuItem>
          <button type="button" onClick={() => void signOut()} className={itemClass}>
            <ArrowRightStartOnRectangleIcon
              aria-hidden="true"
              className="size-4 text-ink-muted"
            />
            {m.signout()}
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  );
}
