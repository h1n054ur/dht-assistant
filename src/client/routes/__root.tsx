import { Bars3Icon } from "@heroicons/react/24/outline";
import {
  createRootRoute,
  Link,
  Outlet,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppSidebar } from "@/client/components/ui/app-sidebar";
import { EntitySearch } from "@/client/components/ui/entity-search";
import { ErrorState } from "@/client/components/ui/error-state";
import { ThemeSwitcher } from "@/client/components/ui/theme-switcher";
import { UserMenu } from "@/client/components/ui/user-menu";
import { WorkspaceSwitcher } from "@/client/components/ui/workspace-switcher";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/client/lib/api";
import { useSession } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";
import { atlasSearchSchema } from "@/shared/search";

export const Route = createRootRoute({
  // Zod 4 schemas are accepted directly; no adapter needed.
  validateSearch: atlasSearchSchema,
  component: RootLayout,
  errorComponent: ({ reset }) => (
    <main className="p-6">
      <ErrorState reset={reset} />
    </main>
  ),
});

function RootLayout() {
  const { data: session, isPending, isRefetching } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  // Dismissal lasts the session: a reminder that cannot be silenced is nagging,
  // one that never returns is a hole in the account.
  const [dismissedPrompt, setDismissedPrompt] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const onAuthPage =
    location.pathname.startsWith("/sign-in") ||
    location.pathname.startsWith("/reset");

  // Someone who arrived by invitation link has no password yet. The magic
  // link's callbackURL already lands them on /welcome, so this only needs to
  // offer the step again later -- it must not redirect, or "Skip for now"
  // bounces straight back and every other link in the app is unreachable.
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

  const onWelcome = location.pathname.startsWith("/welcome");
  const needsPassword =
    me.data && !me.data.hasPassword && !onWelcome && !dismissedPrompt;

  useEffect(() => {
    // isRefetching matters as much as isPending: immediately after signing in
    // the store briefly holds a stale null while it revalidates, and redirecting
    // on that throws the user back to the sign-in page they just came from.
    if (!isPending && !isRefetching && !session && !onAuthPage) {
      void navigate({ to: "/sign-in", search: true });
    }
  }, [isPending, isRefetching, session, onAuthPage, navigate]);

  // The auth pages are not part of the application shell. Navigation and a user
  // menu are meaningless to someone who is not signed in.
  if (onAuthPage) {
    return (
      <div className="min-h-dvh bg-canvas text-ink">
        <div className="flex justify-end gap-2 p-4">
          <ThemeSwitcher />
        </div>
        <main id="content">
          <Outlet />
        </main>
      </div>
    );
  }

  // Keep the shell hidden until the session is known.
  if (isPending || !session) {
    return <div className="h-dvh bg-canvas" aria-busy="true" />;
  }

  return (
    <div className="h-dvh overflow-hidden bg-canvas text-ink">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        {m.skip_to_content()}
      </a>

      <AppSidebar open={menuOpen} onClose={() => setMenuOpen(false)} />

      {/* The window is pinned to the viewport and the content scrolls under it,
          because it applies to whatever view is open rather than to a position
          on one page. */}
      <div className="flex h-dvh flex-col lg:ps-60">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="-ms-2 rounded-md p-2 text-ink-muted hover:bg-surface-raised hover:text-ink lg:hidden"
          >
            <span className="sr-only">{m.open_main_menu()}</span>
            <Bars3Icon aria-hidden="true" className="size-6" />
          </button>

          <div className="me-auto flex min-w-0 flex-1 justify-start">
            <EntitySearch />
          </div>

          <WorkspaceSwitcher />
          <ThemeSwitcher />
          <UserMenu />
        </header>

        {needsPassword ? (
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-accent-soft px-4 py-2 text-sm sm:px-6">
            <span className="text-ink">{m.password_prompt()}</span>
            <Link
              to="/welcome"
              className="font-semibold text-accent hover:underline"
            >
              {m.password_prompt_action()}
            </Link>
            <button
              type="button"
              onClick={() => setDismissedPrompt(true)}
              className="ms-auto text-xs text-ink-muted hover:text-ink"
            >
              {m.password_prompt_dismiss()}
            </button>
          </div>
        ) : null}

        <main id="content" className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
