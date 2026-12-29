import { KeyIcon, TrashIcon } from "@heroicons/react/20/solid";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PasswordField, passwordStrength } from "@/client/components/ui/password-field";
import { Skeleton } from "@/client/components/ui/skeleton";
import { authClient, useSession } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";
import { getLocale } from "@/client/paraglide/runtime.js";

export const Route = createFileRoute("/account")({
  component: Account,
});

function Account() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"idle" | "added" | "failed">("idle");

  const date = new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" });

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [pwStatus, setPwStatus] = useState<
    "idle" | "working" | "done" | "wrong"
  >("idle");

  const changePassword = async () => {
    setPwStatus("working");
    const { error } = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      // Other sessions keep working; changing a password is routine
      // maintenance here, not a response to a compromise.
      revokeOtherSessions: false,
    });
    if (error) {
      setPwStatus("wrong");
      return;
    }
    setCurrent("");
    setNext("");
    setPwStatus("done");
    void queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-serif text-2xl">{m.account_heading()}</h1>
        {session ? (
          <p className="text-sm text-ink-muted">
            {session.user.name} &middot; {session.user.email}
          </p>
        ) : null}
      </header>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-serif text-lg">{m.account_password()}</h2>
          <p className="max-w-prose text-sm text-ink-muted">
            {m.account_password_intro()}
          </p>
        </div>

        <form
          className="flex max-w-sm flex-col gap-4 rounded-lg border border-border bg-surface p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void changePassword();
          }}
        >
          <PasswordField
            label={m.account_current_password()}
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
          />
          <PasswordField
            label={m.account_new_password()}
            value={next}
            onChange={setNext}
            showStrength
          />
          <button
            type="submit"
            disabled={
              pwStatus === "working" ||
              !current ||
              !passwordStrength(next).checks.length
            }
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {m.account_change_password()}
          </button>
          {pwStatus === "done" ? (
            <p role="status" className="text-sm text-ink-muted">
              {m.account_password_changed()}
            </p>
          ) : null}
          {pwStatus === "wrong" ? (
            <p role="alert" className="text-sm text-danger">
              {m.account_password_wrong()}
            </p>
          ) : null}
        </form>
      </section>

    </div>
  );
}
