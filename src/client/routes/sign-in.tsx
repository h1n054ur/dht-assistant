import { FingerPrintIcon } from "@heroicons/react/20/solid";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";
import { Turnstile } from "@/client/components/ui/turnstile";
import { authClient, useSession } from "@/client/lib/auth";
import { m } from "@/client/paraglide/messages.js";

export const Route = createFileRoute("/sign-in")({
  component: SignIn,
});

type Status = "idle" | "working" | "reset" | "failed";

/**
 * Layout follows the Tailwind Plus simple-card sign-in form, on our tokens.
 * The social buttons and the "start a free trial" footer are dropped: there is
 * no OAuth here and no way to sign yourself up, so both would be lies.
 */
const fieldClass =
  "block w-full rounded-md bg-canvas px-3 py-1.5 text-base text-ink outline-1 -outline-offset-1 outline-border placeholder:text-ink-muted focus:outline-2 focus:-outline-offset-2 focus:outline-accent sm:text-sm/6";

const labelClass = "block text-sm/6 font-medium text-ink";

function SignIn() {
  const navigate = useNavigate();
  const { invitationId } = Route.useSearch();
  const { refetch } = useSession();
  const emailId = useId();
  const passwordId = useId();
  const rememberId = useId();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  // A Turnstile token is single use. Bumping this remounts the widget so a
  // retry after a failure never submits a token that has already been spent.
  const [captchaKey, setCaptchaKey] = useState(0);

  const failed = () => {
    setStatus("failed");
    setCaptcha(null);
    setCaptchaKey((key) => key + 1);
  };

  /**
   * Signing in sets the cookie, but the session store does not necessarily
   * know that yet. Navigating first meant landing on a route whose guard still
   * saw a null session and bounced straight back to this page, which read as
   * the form silently resetting. Refetch first, then move.
   */
  const enter = async () => {
    await refetch();
    await navigate({ to: invitationId ? "/welcome" : "/", search: true });
  };

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
  const onToken = useCallback((token: string) => setCaptcha(token), []);

  const signInWithPassword = async () => {
    setStatus("working");
    const { error } = await authClient.signIn.email({
      email,
      password,
      rememberMe: remember,
      fetchOptions: captcha
        ? { headers: { "x-captcha-response": captcha } }
        : undefined,
    });
    if (error) {
      failed();
      return;
    }
    await enter();
  };

  const resetPassword = async () => {
    setStatus("working");
    await authClient.requestPasswordReset({ email, redirectTo: "/reset" });
    // Always the same outcome: whether an address has an account is not
    // something an unauthenticated caller should be able to learn.
    setStatus("reset");
  };

  return (
    <div className="flex min-h-full flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <h1 className="text-center font-serif text-2xl/9 font-bold tracking-tight text-ink">
          {m.app_name()}
        </h1>
        <p className="mt-2 text-center text-sm text-ink-muted">
          {m.app_tagline()}
        </p>
      </div>

      <div className="mt-10 sm:mx-auto sm:w-full sm:max-w-[480px]">
        <div className="rounded-lg border border-border bg-surface px-6 py-10 shadow-sm sm:px-12">
          <form
            className="space-y-6"
            onSubmit={(event) => {
              event.preventDefault();
              void signInWithPassword();
            }}
          >
            <div>
              <label htmlFor={emailId} className={labelClass}>
                {m.signin_email_label()}
              </label>
              <div className="mt-2">
                <input
                  id={emailId}
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor={passwordId} className={labelClass}>
                {m.signin_password_label()}
              </label>
              <div className="mt-2">
                <input
                  id={passwordId}
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <input
                  id={rememberId}
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  className="size-4 rounded-sm border-border accent-accent"
                />
                <label htmlFor={rememberId} className="text-sm/6 text-ink">
                  {m.signin_remember()}
                </label>
              </div>

              <button
                type="button"
                onClick={() => void resetPassword()}
                disabled={!email || status === "working"}
                className="text-sm/6 font-semibold text-accent hover:underline disabled:opacity-50"
              >
                {m.signin_forgot()}
              </button>
            </div>

            {siteKey ? (
              <Turnstile key={captchaKey} siteKey={siteKey} onToken={onToken} />
            ) : null}

            <button
              type="submit"
              disabled={status === "working" || !email || !password}
              className="flex w-full justify-center rounded-md bg-accent px-3 py-1.5 text-sm/6 font-semibold text-accent-ink shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {status === "working" ? m.signin_verifying() : m.signin_submit()}
            </button>
          </form>

          {status === "reset" ? (
            <p role="status" className="mt-6 text-sm text-ink-muted">
              {m.signin_reset_sent()}
            </p>
          ) : null}
          {status === "failed" ? (
            <p role="alert" className="mt-6 text-sm text-danger">
              {m.signin_bad_credentials()}
            </p>
          ) : null}
        </div>

        <p className="mt-10 text-center text-sm/6 text-ink-muted">
          {m.signin_invite_only()}
        </p>
      </div>
    </div>
  );
}
