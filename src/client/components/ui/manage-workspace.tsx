import {
  Combobox,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from "@headlessui/react";
import { TrashIcon } from "@heroicons/react/20/solid";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal } from "@/client/components/ui/modal";
import { api } from "@/client/lib/api";
import { DatasetPanel } from "@/client/components/ui/dataset-panel";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

interface Candidate {
  userId: string;
  name: string;
  email: string;
}

/**
 * Manage a workspace's members.
 *
 * Built on the Tailwind Plus combobox and stacked-list patterns, with their
 * palettes mapped onto our tokens.
 *
 * People who have been invited but have not signed in yet appear here too, and
 * are marked as such. Requiring a confirmed address was a deadlock: inviting
 * somebody creates their account unverified, so the person you had just
 * invited was the one person you could not add. Membership is not access in
 * any case: reaching data still needs a sign-in, and signing in needs the link
 * sent to that address.
 *
 * The search is fuzzy, so a half-remembered surname still finds its person.
 */
export function ManageWorkspace({
  workspaceId,
  workspaceName,
  open,
  onClose,
}: {
  workspaceId: string;
  workspaceName: string;
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"members" | "data">("members");

  const date = new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" });
  const [query, setQuery] = useState("");

  const members = useQuery({
    enabled: open,
    queryKey: ["workspace", "members", workspaceId],
    queryFn: async () => {
      const response = await api.workspace.members.$get();
      if (!response.ok) throw new Error("members failed");
      return response.json();
    },
  });

  const candidates = useQuery({
    enabled: open && Boolean(members.data?.canManage),
    queryKey: ["workspace", "candidates", workspaceId, query],
    queryFn: async () => {
      const response = await api.workspace.candidates.$get({
        query: query ? { q: query } : {},
      });
      if (!response.ok) throw new Error("candidates failed");
      return response.json();
    },
    placeholderData: (previous) => previous,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["workspace"] });
  };

  const add = useMutation({
    mutationFn: async (userId: string) => {
      const response = await api.workspace.members.$post({
        json: { userId, role: "member" },
      });
      return response.json();
    },
    onSuccess: () => {
      setQuery("");
      invalidate();
    },
  });

  const remove = useMutation({
    mutationFn: async (userId: string) => {
      const response = await api.workspace.members[":userId"].$delete({
        param: { userId },
      });
      return response.json();
    },
    onSuccess: invalidate,
  });

  const roleLabel = (role: string) =>
    role === "owner"
      ? m.workspace_role_owner()
      : role === "admin"
        ? m.workspace_role_admin()
        : m.workspace_role_member();

  const failure =
    (add.data && "ok" in add.data && !add.data.ok ? add.data.message : null) ??
    (remove.data && "ok" in remove.data && !remove.data.ok
      ? remove.data.message
      : null);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.workspace_manage()}
      description={workspaceName}
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-90"
        >
          {m.records_close()}
        </button>
      }
    >
      {/*
        Two tabs, because who can see a workspace and what is in it are
        different jobs done at different times. Stacking them would put a file
        picker under a member list that is usually longer than the modal.
      */}
      <div className="mb-4 border-b border-border">
        <nav aria-label={m.workspace_manage()} className="-mb-px flex gap-6">
          {(["members", "data"] as const).map((name) => (
            <button
              key={name}
              type="button"
              aria-current={tab === name ? "page" : undefined}
              onClick={() => setTab(name)}
              className={`border-b-2 px-1 py-2 text-sm font-medium ${
                tab === name
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-muted hover:border-border hover:text-ink"
              }`}
            >
              {name === "members" ? m.tab_members() : m.tab_data()}
            </button>
          ))}
        </nav>
      </div>

      {tab === "data" ? (
        <DatasetPanel canManage={Boolean(members.data?.canManage)} />
      ) : (
        <>
      {members.data?.canManage ? (
        <div className="mb-4">
          <label
            htmlFor="add-member"
            className="block text-sm font-medium text-ink"
          >
            {m.workspace_add_member()}
          </label>
          <Combobox
            value={null}
            onChange={(person: Candidate | null) => {
              if (person) add.mutate(person.userId);
            }}
          >
            <div className="relative mt-1">
              <ComboboxInput
                id="add-member"
                className="block w-full rounded-md border border-border bg-canvas px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-accent"
                placeholder={m.workspace_add_hint()}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                displayValue={() => query}
              />
              <ComboboxOptions className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-md border border-border bg-surface py-1 shadow-lg">
                {candidates.data?.candidates.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-ink-muted">
                    {m.workspace_no_candidates()}
                  </p>
                ) : null}
                {candidates.data?.candidates.map((person) => (
                  <ComboboxOption
                    key={person.userId}
                    value={person}
                    className="cursor-default px-3 py-2 text-sm text-ink select-none data-focus:bg-accent-soft data-focus:outline-hidden"
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="truncate font-medium">{person.name}</span>
                      {/*
                        Somebody invited who has not signed in yet. Worth
                        saying: adding them is correct and expected, but an
                        administrator should know the address is unconfirmed
                        rather than discover it when the person never appears.
                      */}
                      {person.verified ? null : (
                        <span className="shrink-0 rounded-sm bg-surface-raised px-1.5 py-0.5 text-[11px] text-ink-muted">
                          {m.workspace_invited_pending()}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-ink-muted">
                      {person.email}
                    </span>
                  </ComboboxOption>
                ))}
              </ComboboxOptions>
            </div>
          </Combobox>
        </div>
      ) : (
        <p className="mb-4 text-xs text-ink-muted">{m.workspace_manage_denied()}</p>
      )}

      <h3 className="text-xs font-semibold tracking-wide text-ink uppercase">
        {m.workspace_members()}
      </h3>
      <ul className="mt-1 divide-y divide-border">
        {members.data?.members.map((person) => (
          <li key={person.userId} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{person.name}</p>
              <p className="truncate text-xs text-ink-muted">{person.email}</p>
            </div>
            <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10px] text-ink-muted">
              {roleLabel(person.role)}
            </span>
            {/* The owner cannot be removed by anyone, so no control is offered
                rather than one that fails when pressed. */}
            {members.data.canManage && person.role !== "owner" ? (
              <button
                type="button"
                onClick={() => remove.mutate(person.userId)}
                disabled={remove.isPending}
                aria-label={`${m.workspace_remove_member()}: ${person.name}`}
                className="shrink-0 rounded p-1 text-ink-muted hover:bg-surface-raised hover:text-danger disabled:opacity-50"
              >
                <TrashIcon aria-hidden="true" className="size-4" />
              </button>
            ) : (
              <span
                className="shrink-0 p-1 text-[10px] text-ink-muted"
                title={m.workspace_owner_locked()}
              >
                —
              </span>
            )}
          </li>
        ))}
      </ul>

      {failure ? <p className="mt-3 text-sm text-danger">{failure}</p> : null}
        </>
      )}

    </Modal>
  );
}
