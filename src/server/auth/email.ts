import type { ServerEnv } from "../env";

/**
 * Transactional email through a relay Worker.
 *
 * Cloudflare's `send_email` binding exists only inside a Worker -- there is no
 * REST equivalent -- so a container cannot send directly. A small standalone
 * Worker holds the binding and this posts to it over a shared secret. That
 * keeps email delivery separate from the application deployment.
 *
 * The HTML templates live in the relay. Some mail clients
 * strip <style> blocks and do not understand custom properties, so every colour
 * there is inline and literal. That is the one place in this codebase where
 * hardcoded colour is correct.
 */
export type EmailTemplate = "invite" | "reset";

interface SendRequest {
  template: EmailTemplate;
  to: string;
  url: string;
  expiresInHours?: number;
}

export class EmailNotConfiguredError extends Error {
  constructor() {
    super("EMAIL_RELAY_URL and EMAIL_RELAY_SECRET are not set");
    this.name = "EmailNotConfiguredError";
  }
}

async function post(env: ServerEnv, body: SendRequest): Promise<void> {
  if (!env.EMAIL_RELAY_URL || !env.EMAIL_RELAY_SECRET) {
    throw new EmailNotConfiguredError();
  }

  const response = await fetch(env.EMAIL_RELAY_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.EMAIL_RELAY_SECRET}`,
    },
    body: JSON.stringify({ ...body, from: env.EMAIL_FROM }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // The address is deliberately absent: this lands in logs.
    throw new Error(
      `email relay refused ${body.template}: ${response.status} ${await response
        .text()
        .catch(() => "")}`.trim(),
    );
  }
}

export async function sendInviteEmail(
  env: ServerEnv,
  to: string,
  url: string,
  expiresInHours = 24,
): Promise<void> {
  await post(env, { template: "invite", to, url, expiresInHours });
}

export async function sendResetPasswordEmail(
  env: ServerEnv,
  to: string,
  url: string,
): Promise<void> {
  await post(env, { template: "reset", to, url });
}
