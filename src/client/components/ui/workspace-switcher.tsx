import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import {
  CheckIcon,
  Cog6ToothIcon,
  PlusIcon,
  Squares2X2Icon,
  TrashIcon,
} from "@heroicons/react/20/solid";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Copyable } from "@/client/components/ui/copyable";
import { ManageWorkspace } from "@/client/components/ui/manage-workspace";
import { Modal } from "@/client/components/ui/modal";
import {
  organization,
  useActiveOrganization,
  useListOrganizations,
  useSession,
} from "@/client/lib/auth";
import { DatasetPanel } from "@/client/components/ui/dataset-panel";
import { m } from "@/client/paraglide/messages.js";

const itemClass =
  "group flex w-full items-center gap-3 px-3 py-2 text-sm text-ink data-focus:bg-surface-raised data-focus:outline-hidden";

/**
 * Workspace switcher.
 *
 * The active workspace is the tenant key: Better Auth writes it to
 * `session.activeOrganizationId`, the server lifts it onto the request, and
 * row-level security scopes every query to it. Switching here is therefore a
 * server-side change, not client state -- which is why it goes through the
 * organization plugin rather than a local store.
 */
export function WorkspaceSwitcher() {
  const { data: session } = useSession();
  const { data: workspaces } = useListOrganizations();
  const { data: active } = useActiveOrganization();
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  /** The workspace just created, which turns the dialog into its second step. */
  const [made, setMade] = useState<string | null>(null);
  /** The workspace queued for deletion, and the name typed to confirm it. */
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [confirmName, setConfirmName] = useState("");
  const [deleteFailed, setDeleteFailed] = useState(false);
  /** The workspace whose members are being managed. */
  const [managing, setManaging] = useState<{ id: string; name: string } | null>(
    null,
  );

  if (!session) return null;

  /**
   * Changing workspace empties the cache.
   *
   * Every atlas query is keyed on the selection and not on the tenant, so
   * switching changed no key and React Query served the previous workspace's
   * answers -- the switch appeared to do nothing until the page was reloaded.
   *
   * Clearing rather than invalidating, and clearing everything rather than the
   * atlas keys: nothing cached under one tenant is safe to show under another,
   * and a list of exceptions is a list of things to get wrong later.
   */
  const switchTo = async (organizationId: string) => {
    setBusy(true);
    setFailed(false);
    await organization.setActive({ organizationId });
    queryClient.clear();
    setBusy(false);
  };

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setFailed(false);
    // A slug has to be unique across the install, so it is derived from the
    // name and suffixed rather than assumed free.
    const slug = `${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40)}-${Math.random().toString(36).slice(2, 7)}`;
    const { data, error } = await organization.create({ name: name.trim(), slug });
    if (error || !data) {
      setFailed(true);
      setBusy(false);
      return;
    }
    // Made active before the second step, because the upload posts to whatever
    // workspace is active -- a file loaded here must land in the one just made.
    await organization.setActive({ organizationId: data.id });
    // Same reason as switchTo: this is a change of tenant.
    queryClient.clear();
    setBusy(false);
    setMade(name.trim());
  };

  /** Close the create dialog and forget both steps. */
  const finishCreating = () => {
    setCreating(false);
    setMade(null);
    setName("");
  };

  const remove = async () => {
    if (!doomed || confirmName !== doomed.name) return;
    setBusy(true);
    setDeleteFailed(false);
    const { error } = await organization.delete({ organizationId: doomed.id });
    if (error) {
      setDeleteFailed(true);
      setBusy(false);
      return;
    }
    // Deleting the workspace you were in leaves the session pointing at
    // nothing, so move to whichever remains rather than leaving the header
    // naming a workspace that is gone.
    const remaining = workspaces?.filter((w) => w.id !== doomed.id) ?? [];
    if (active?.id === doomed.id) {
      await organization.setActive({
        organizationId: remaining[0]?.id ?? null,
      });
    }
    setBusy(false);
    setDoomed(null);
    setConfirmName("");
  };

  const label = active?.name ?? m.workspace_none();

  return (
    <Menu as="div" className="relative inline-block text-start">
      <MenuButton
        disabled={busy}
        className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-raised disabled:opacity-50"
        aria-label={m.workspace_switch()}
      >
        <Squares2X2Icon aria-hidden="true" className="size-4 text-ink-muted" />
        <span className="max-w-40 truncate">
          {busy ? m.workspace_creating() : label}
        </span>
      </MenuButton>

      <MenuItems
        transition
        className="absolute end-0 z-20 mt-2 w-64 origin-top-end rounded-md border border-border bg-surface py-1 shadow-lg transition data-closed:scale-95 data-closed:opacity-0"
      >
        {workspaces?.map((workspace) => (
          <MenuItem key={workspace.id} as="div" className="group/row flex items-center">
            <>
              <button
                type="button"
                onClick={() => void switchTo(workspace.id)}
                className={`${itemClass} flex-1`}
              >
                <CheckIcon
                  aria-hidden="true"
                  className={`size-4 ${
                    workspace.id === active?.id ? "text-accent" : "invisible"
                  }`}
                />
                <span className="truncate">{workspace.name}</span>
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setManaging({ id: workspace.id, name: workspace.name });
                }}
                aria-label={`${m.workspace_manage()}: ${workspace.name}`}
                className="rounded p-1.5 text-ink-muted opacity-0 transition-opacity hover:bg-surface-raised hover:text-ink focus-visible:opacity-100 group-hover/row:opacity-100"
              >
                <Cog6ToothIcon aria-hidden="true" className="size-4" />
              </button>
              <button
                type="button"
                onClick={(event) => {
                  // Keep the menu open: the confirmation is the next step, and
                  // closing underneath it loses the context of what was picked.
                  event.preventDefault();
                  event.stopPropagation();
                  setDeleteFailed(false);
                  setConfirmName("");
                  setDoomed({ id: workspace.id, name: workspace.name });
                }}
                aria-label={`${m.workspace_delete()}: ${workspace.name}`}
                className="me-2 rounded p-1.5 text-ink-muted opacity-0 transition-opacity hover:bg-surface-raised hover:text-danger focus-visible:opacity-100 group-hover/row:opacity-100"
              >
                <TrashIcon aria-hidden="true" className="size-4" />
              </button>
            </>
          </MenuItem>
        ))}

        {workspaces?.length ? (
          <div className="my-1 border-t border-border" role="none" />
        ) : null}

        <MenuItem>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setName("");
              setCreating(true);
            }}
            className={itemClass}
          >
            <PlusIcon aria-hidden="true" className="size-4 text-ink-muted" />
            {m.workspace_new()}
          </button>
        </MenuItem>
      </MenuItems>

      <Modal
        open={creating}
        onClose={finishCreating}
        title={made ? m.workspace_created_title({ name: made }) : m.workspace_create_title()}
        description={made ? m.workspace_created_intro() : m.workspace_create_intro()}
        footer={
          made ? (
            <button
              type="button"
              onClick={finishCreating}
              className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-90"
            >
              {m.action_done()}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={finishCreating}
                className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-raised"
              >
                {m.action_cancel()}
              </button>
              <button
                type="button"
                onClick={() => void create()}
                disabled={busy || !name.trim()}
                className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy ? m.workspace_creating() : m.action_create()}
              </button>
            </>
          )
        }
      >
        {/*
          The second step, offered rather than demanded. A workspace with
          nothing in it is a valid thing to want -- members can be added first
          and data later -- so this is skippable by closing.
        */}
        {made ? <DatasetPanel canManage /> : <>
        <label
          htmlFor="workspace-name"
          className="block text-sm font-medium text-ink"
        >
          {m.workspace_name_label()}
        </label>
        <input
          id="workspace-name"
          type="text"
          value={name}
          autoFocus
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && name.trim() && !busy) void create();
          }}
          className="mt-1 block w-full rounded-md border border-border bg-canvas px-3 py-1.5 text-sm text-ink outline-none focus:border-accent"
        />
        {failed ? (
          <p className="mt-2 text-sm text-danger">
            {m.workspace_create_failed()}
          </p>
        ) : null}
        </>}
      </Modal>

      <Modal
        open={doomed !== null}
        onClose={() => setDoomed(null)}
        title={m.workspace_delete_title()}
        description={m.workspace_delete_warning()}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDoomed(null)}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-raised"
            >
              {m.action_cancel()}
            </button>
            <button
              type="button"
              onClick={() => void remove()}
              disabled={busy || confirmName !== doomed?.name}
              className="rounded-md bg-danger px-3 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? m.workspace_deleting() : m.action_delete()}
            </button>
          </>
        }
      >
        <Copyable value={doomed?.name ?? ""} />
        <label
          htmlFor="workspace-confirm"
          className="mt-4 block text-sm font-medium text-ink"
        >
          {m.workspace_delete_confirm_label()}
        </label>
        <input
          id="workspace-confirm"
          type="text"
          value={confirmName}
          autoComplete="off"
          onChange={(event) => setConfirmName(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              confirmName === doomed?.name &&
              !busy
            ) {
              void remove();
            }
          }}
          className="mt-1 block w-full rounded-md border border-border bg-canvas px-3 py-1.5 text-sm text-ink outline-none focus:border-accent"
        />
        {deleteFailed ? (
          <p className="mt-2 text-sm text-danger">
            {m.workspace_delete_failed()}
          </p>
        ) : null}
      </Modal>

      {managing ? (
        <ManageWorkspace
          workspaceId={managing.id}
          workspaceName={managing.name}
          open={managing !== null}
          onClose={() => setManaging(null)}
        />
      ) : null}
    </Menu>
  );
}
