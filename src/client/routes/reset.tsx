import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { authClient } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";

export const Route = createFileRoute("/reset")({
  component: ResetPassword,
});

type Status = "idle" | "working" | "done" | "mismatch" | "short" | "invalid";

const fieldClass =
  "block w-full rounded-md bg-canvas px-3 py-1.5 text-base text-ink outline-1 -outline-offset-1 outline-border focus:outline-2 focus:-outline-offset-2 focus:outline-accent sm:text-sm/6";

function ResetPassword() {
  const navigate = useNavigate();
  const search = Route.useSearch() as { token?: unknown };
  const token = typeof search.token === "string" ? search.token : undefined;

  const passwordId = useId();
  const confirmId = useId();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<Status>("idle");

  const submit = async () => {
    if (password.length < 8) return setStatus("short");
    if (password !== confirm) return setStatus("mismatch");
    if (!token) return setStatus("invalid");

    setStatus("working");
    const { error } = await authClient.resetPassword({
      newPassword: password,
      token,
    });
    if (error) {
      setStatus("invalid");
      return;
    }
    setStatus("done");
    // Give the confirmation a moment to be read before moving on.
    setTimeout(() => void navigate({ to: "/sign-in" }), 1500);
  };

  return (
    <div className="flex min-h-full flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <h1 className="text-center font-serif text-2xl/9 font-bold tracking-tight text-ink">
          {m.reset_heading()}
        </h1>
        <p className="mt-2 text-center text-sm text-ink-muted">
          {m.reset_intro()}
        </p>
      </div>

      <div className="mt-10 sm:mx-auto sm:w-full sm:max-w-[480px]">
        <div className="rounded-lg border border-border bg-surface px-6 py-10 shadow-sm sm:px-12">
          {/* A missing token means the link was mangled or already consumed, so
              say that instead of presenting a form that cannot work. */}
          {!token ? (
            <p role="alert" className="text-sm text-danger">
              {m.reset_invalid()}
            </p>
          ) : (
            <form
              className="space-y-6"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div>
                <label
                  htmlFor={passwordId}
                  className="block text-sm/6 font-medium text-ink"
                >
                  {m.reset_new_password()}
                </label>
                <div className="mt-2">
                  <input
                    id={passwordId}
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor={confirmId}
                  className="block text-sm/6 font-medium text-ink"
                >
                  {m.reset_confirm()}
                </label>
                <div className="mt-2">
                  <input
                    id={confirmId}
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={status === "working" || !password || !confirm}
                className="flex w-full justify-center rounded-md bg-accent px-3 py-1.5 text-sm/6 font-semibold text-accent-ink shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {m.reset_submit()}
              </button>
            </form>
          )}

          {status === "done" ? (
            <p role="status" className="mt-6 text-sm text-ink-muted">
              {m.reset_done()}
            </p>
          ) : null}
          {status === "mismatch" ? (
            <p role="alert" className="mt-6 text-sm text-danger">
              {m.reset_mismatch()}
            </p>
          ) : null}
          {status === "short" ? (
            <p role="alert" className="mt-6 text-sm text-danger">
              {m.reset_too_short()}
            </p>
          ) : null}
          {status === "invalid" && token ? (
            <p role="alert" className="mt-6 text-sm text-danger">
              {m.reset_invalid()}
            </p>
          ) : null}
        </div>

        <p className="mt-10 text-center text-sm/6">
          <Link to="/sign-in" className="font-semibold text-accent hover:underline">
            {m.reset_back()}
          </Link>
        </p>
      </div>
    </div>
  );
}
