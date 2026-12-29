import {
  ArrowPathIcon,
  NoSymbolIcon,
  UserPlusIcon,
} from "@heroicons/react/20/solid";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Skeleton } from "@/client/components/ui/skeleton";
import { api } from "@/client/lib/api";
import { authClient } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

export const Route = createFileRoute("/users")({
  component: People,
});

interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  banned?: boolean | null;
  createdAt: string | Date;
  emailVerified?: boolean;
}

/**
 * Access administration. Creating someone here is the invitation: there is no
 * public sign-up, so a user row is the only way in, and the magic link that
 * follows is how they first reach it.
 *
 * All of this is Better Auth's admin plugin rather than our own user table
 * surface, for the same reason the rest of auth is: one implementation of a
 * thing, not two that can disagree.
 */
function People() {
  const queryClient = useQueryClient();
  const date = new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" });

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [notice, setNotice] = useState<string | null>(null);
  // The real message from the server. Guessing at the cause was worse than
  // useless: "the address may already be in use" was shown for a permission
  // error, which sent the reader looking in exactly the wrong place.
  const [failed, setFailed] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: async () => {
      const { data } = await authClient.admin.listUsers({
        query: { limit: 200 },
      });
      return (data?.users ?? []) as ManagedUser[];
    },
  });

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });

  const invite = useMutation({
    mutationFn: async () => {
      setFailed(null);
      // A random password nobody is told: the account must exist before a
      // magic link can be issued for it, and the invitee sets their own.
      // One server-side call: creating the row and sending the link are the
      // same act, and doing it here avoids the Turnstile check that guards the
      // public magic-link endpoint and silently swallowed the email.
      const response = await api.invite.$post({
        json: { email, name, role },
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.message ?? "Could not send that invitation.");
      }
      return result;
    },
    onSuccess: (result) => {
      setNotice(
        result?.existed ? m.admin_resent() : m.admin_sent({ email }),
      );
      setName("");
      setEmail("");
      refresh();
    },
    onError: (error: Error) => setFailed(error.message),
  });

  const resend = useMutation({
    mutationFn: async (person: { email: string; name: string }) => {
      const response = await api.invite.$post({
        json: { email: person.email, name: person.name, role: "user" },
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.message ?? "Could not resend that invitation.");
      }
    },
    onSuccess: () => setNotice(m.admin_resent()),
    onError: (error: Error) => setFailed(error.message),
  });

  const setBanned = useMutation({
    mutationFn: async ({ id, banned }: { id: string; banned: boolean }) => {
      if (banned) await authClient.admin.banUser({ userId: id });
      else await authClient.admin.unbanUser({ userId: id });
    },
    onSuccess: refresh,
  });

  const statusOf = (user: ManagedUser) =>
    user.banned
      ? { label: m.admin_status_banned(), tone: "text-danger" }
      : user.emailVerified
        ? { label: m.admin_status_active(), tone: "text-ink-muted" }
        : { label: m.admin_status_invited(), tone: "text-ink-muted" };

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <header>
        <h1 className="font-serif text-2xl font-semibold tracking-tight">
          {m.admin_heading()}
        </h1>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          {m.admin_intro()}
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="font-serif text-base font-semibold">
          {m.admin_invite()}
        </h2>
        {/* An account with no workspace reads nothing, so say it here. */}
        <p className="text-sm text-ink-muted">{m.admin_invite_workspace_hint()}</p>
        <form
          className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-4"
          onSubmit={(event) => {
            event.preventDefault();
            invite.mutate();
          }}
        >
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
            {m.admin_name()}
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="rounded-md bg-canvas px-3 py-1.5 text-sm text-ink outline-1 -outline-offset-1 outline-border focus:outline-2 focus:outline-accent"
            />
          </label>
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
            {m.admin_email()}
            <input
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="rounded-md bg-canvas px-3 py-1.5 text-sm text-ink outline-1 -outline-offset-1 outline-border focus:outline-2 focus:outline-accent"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {m.admin_role()}
            <select
              value={role}
              onChange={(event) =>
                setRole(event.target.value as "user" | "admin")
              }
              className="rounded-md bg-canvas px-3 py-1.5 text-sm text-ink outline-1 -outline-offset-1 outline-border"
            >
              <option value="user">{m.admin_role_researcher()}</option>
              <option value="admin">{m.admin_role_admin()}</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={invite.isPending || !name || !email}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <UserPlusIcon aria-hidden="true" className="size-4" />
            {m.admin_send()}
          </button>
        </form>
        {notice ? (
          <p role="status" className="text-sm text-ink-muted">
            {notice}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            {failed}
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        {users.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : (users.data ?? []).length === 0 ? (
          <p className="text-sm text-ink-muted">{m.admin_nobody()}</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-border text-xs text-ink-muted">
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {m.admin_name()}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {m.admin_status()}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {m.admin_role()}
                  </th>
                  <th scope="col" className="px-4 py-2 text-end font-medium">
                    {m.admin_created()}
                  </th>
                  <th scope="col" className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(users.data ?? []).map((user) => {
                  const status = statusOf(user);
                  return (
                    <tr key={user.id}>
                      <td className="px-4 py-3">
                        <div className="text-sm text-ink">{user.name}</div>
                        <div className="text-xs text-ink-muted">{user.email}</div>
                      </td>
                      <td className={`px-4 py-3 text-xs ${status.tone}`}>
                        {status.label}
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-muted">
                        {user.role === "admin"
                          ? m.admin_role_admin()
                          : m.admin_role_researcher()}
                      </td>
                      <td className="px-4 py-3 text-end text-xs tabular-nums text-ink-muted">
                        {date.format(new Date(user.createdAt))}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          {!user.emailVerified && !user.banned ? (
                            <button
                              type="button"
                              onClick={() =>
                                resend.mutate({ email: user.email, name: user.name })
                              }
                              title={m.admin_resend()}
                              className="rounded-md border border-border p-1.5 text-ink-muted hover:bg-surface-raised hover:text-ink"
                            >
                              <span className="sr-only">{m.admin_resend()}</span>
                              <ArrowPathIcon aria-hidden="true" className="size-4" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              setBanned.mutate({
                                id: user.id,
                                banned: !user.banned,
                              })
                            }
                            title={
                              user.banned ? m.admin_restore() : m.admin_revoke()
                            }
                            className="rounded-md border border-border p-1.5 text-ink-muted hover:bg-surface-raised hover:text-danger"
                          >
                            <span className="sr-only">
                              {user.banned ? m.admin_restore() : m.admin_revoke()}
                            </span>
                            <NoSymbolIcon aria-hidden="true" className="size-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
