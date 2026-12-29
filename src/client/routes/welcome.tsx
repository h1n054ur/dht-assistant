import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { PasswordField, passwordStrength } from "@/client/components/ui/password-field";
import { api } from "@/client/lib/api";
import { organization } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";

export const Route = createFileRoute("/welcome")({
  component: Welcome,
});

/**
 * Where an invited person lands after their first sign-in.
 *
 * They arrived by a link, so they are already authenticated and have no
 * password. Better Auth's setPassword is for exactly this case: it works on a
 * session rather than on a reset token, so nobody has to invent a credential
 * before they have one.
 */
function Welcome() {
  const navigate = useNavigate();
  const { invitationId } = Route.useSearch();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"idle" | "working" | "done" | "failed">(
    "idle",
  );

  const strong = passwordStrength(password).checks.length;

  // Workspace invitations require a signed-in recipient and an explicit choice.
  if (typeof invitationId === "string" && invitationId) {
    return (
      <div className="mx-auto max-w-md py-10">
        <button
          type="button"
          className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
          disabled={status === "working"}
          onClick={async () => {
            setStatus("working");
            const result = await organization.acceptInvitation({ invitationId }).catch(() => null);
            if (!result?.data) return setStatus("failed");
            window.location.replace("/");
          }}
        >
          {m.welcome_accept()}
        </button>
        {status === "failed" ? <p role="alert" className="mt-3 text-danger">{m.welcome_invalid()}</p> : null}
      </div>
    );
  }

  const submit = async () => {
    setStatus("working");
    const response = await api["set-password"].$post({
      json: { newPassword: password },
    });
    if (!response.ok) {
      setStatus("failed");
      return;
    }
    setStatus("done");
    // /api/me is what the shell reads to decide whether to nag about a missing
    // password, and it is cached. Without this the banner outlives the thing it
    // is complaining about.
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    setTimeout(() => void navigate({ to: "/", search: true }), 1200);
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 py-10">
      <header>
        <h1 className="font-serif text-2xl font-semibold tracking-tight">
          {m.welcome_heading()}
        </h1>
        <p className="mt-2 text-sm text-ink-muted">{m.welcome_intro()}</p>
      </header>

      <form
        className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <PasswordField
          label={m.reset_new_password()}
          value={password}
          onChange={setPassword}
          showStrength
        />

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={!strong || status === "working"}
            className="flex-1 rounded-md bg-accent px-3 py-1.5 text-sm/6 font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {m.reset_submit()}
          </button>
          <button
            type="button"
            onClick={() => void navigate({ to: "/", search: true })}
            className="text-sm text-ink-muted hover:text-ink"
          >
            {m.welcome_skip()}
          </button>
        </div>

        {status === "done" ? (
          <p role="status" className="text-sm text-ink-muted">
            {m.welcome_done()}
          </p>
        ) : null}
        {status === "failed" ? (
          <p role="alert" className="text-sm text-danger">
            {m.signin_failed()}
          </p>
        ) : null}
      </form>
    </div>
  );
}
