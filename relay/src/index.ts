import { EmailMessage } from "cloudflare:email";

/**
 * Email relay.
 *
 * Cloudflare's send_email binding exists only inside a Worker and has no REST
 * equivalent, so the DHT Atlas container cannot send directly. This Worker
 * holds the binding and accepts authenticated requests from it.
 *
 * Colours are literal hex rather than
 * theme tokens because mail clients strip <style> blocks and do not understand
 * custom properties -- this is the one place where hardcoded colour is right.
 */
interface Env {
  EMAIL: { send(message: EmailMessage): Promise<void> };
  RELAY_SECRET: string;
}

const FROM_ADDRESS = "invites@example.org";
const FROM_NAME = "DHT Atlas";

const INK = "#23272e";
const INK_MUTED = "#6b7280";
const BORDER = "#e3e6ea";
const CANVAS = "#f7f8f9";
const SURFACE = "#ffffff";
const ACCENT = "#1f6f9a";
const ACCENT_INK = "#ffffff";

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const SERIF = "'Iowan Old Style',Palatino,Georgia,serif";

interface Template {
  subject: string;
  heading: string;
  /** Paragraphs before the call to action. */
  body: string[];
  action: { label: string; url: string };
  /** Paragraphs after the call to action, e.g. the "if you did not ask" note. */
  footer: string[];
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function renderHtml(t: Template): string {
  const paragraph = (text: string, colour = INK) =>
    `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${colour};">${escapeHtml(text)}</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(t.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:${CANVAS};">
<!-- Preheader: the grey line clients show beside the subject. -->
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(t.body[0] ?? "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${CANVAS};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
        <tr>
          <td align="center" style="padding-bottom:24px;">
            <span style="font-family:${SERIF};font-size:20px;font-weight:700;color:${INK};">${FROM_NAME}</span>
          </td>
        </tr>
        <tr>
          <td style="background-color:${SURFACE};border:1px solid ${BORDER};border-radius:8px;padding:32px;">
            <h1 style="margin:0 0 20px;font-family:${SERIF};font-size:22px;line-height:30px;font-weight:700;color:${INK};">${escapeHtml(t.heading)}</h1>
            ${t.body.map((p) => paragraph(p)).join("\n            ")}
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
              <tr>
                <td align="center" bgcolor="${ACCENT}" style="border-radius:6px;">
                  <a href="${escapeHtml(t.action.url)}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:${ACCENT_INK};text-decoration:none;border-radius:6px;">${escapeHtml(t.action.label)}</a>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 8px;font-family:${FONT};font-size:13px;line-height:20px;color:${INK_MUTED};">If the button does not work, copy this address into your browser:</p>
            <p style="margin:0;font-family:${FONT};font-size:13px;line-height:20px;word-break:break-all;"><a href="${escapeHtml(t.action.url)}" style="color:${ACCENT};">${escapeHtml(t.action.url)}</a></p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 8px 0;">
            ${t.footer.map((p) => paragraph(p, INK_MUTED)).join("\n            ")}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function renderText(t: Template): string {
  return [
    t.heading,
    "",
    ...t.body,
    "",
    t.action.label + ":",
    t.action.url,
    "",
    ...t.footer,
  ].join("\n");
}

/** Base64 with CRLF folding, so no line can exceed the SMTP limit. */
function base64Body(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return (btoa(binary).match(/.{1,76}/g) ?? []).join("\r\n");
}

/**
 * multipart/alternative: the plain text part is a real fallback, not a
 * formality. Some readers prefer it, and a link that only exists inside HTML is
 * a link some people cannot reach.
 */
function mime(to: string, t: Template): string {
  const boundary = `b${crypto.randomUUID().replace(/-/g, "")}`;
  return [
    `From: ${FROM_NAME} <${FROM_ADDRESS}>`,
    `To: <${to}>`,
    `Subject: ${t.subject}`,
    `Message-ID: <${crypto.randomUUID()}@${FROM_ADDRESS.split("@")[1]}>`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(renderText(t)),
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(renderHtml(t)),
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

async function send(env: Env, to: string, template: Template): Promise<void> {
  await env.EMAIL.send(new EmailMessage(FROM_ADDRESS, to, mime(to, template)));
}

function inviteTemplate(url: string, expiresInHours: number): Template {
  return {
    subject: "Your invitation to DHT Atlas",
    heading: "You have been invited",
    body: [
      "You have been given access to DHT Atlas, a map of historical convict records.",
      "Use the link below to sign in. You will be asked to set a password once you are in.",
    ],
    action: { label: "Sign in to DHT Atlas", url },
    footer: [
      `The link works once and expires in ${expiresInHours} hours. If it expires before you use it, ask whoever invited you to send another.`,
      "If you were not expecting this, you can ignore this message.",
    ],
  };
}

function resetTemplate(url: string): Template {
  return {
    subject: "Reset your DHT Atlas password",
    heading: "Reset your password",
    body: ["Use the link below to choose a new password."],
    action: { label: "Choose a new password", url },
    footer: [
      "The link works once and expires in an hour.",
      "If you did not ask to reset your password, you can ignore this message. Your password will not change.",
    ],
  };
}

interface SendRequest {
  template: "invite" | "reset";
  to: string;
  url: string;
  expiresInHours?: number;
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/**
 * Constant-time comparison. A bearer check that short-circuits on the first
 * differing byte leaks the secret one character at a time to a patient caller.
 */
function secretMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }

    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!env.RELAY_SECRET || !secretMatches(token, env.RELAY_SECRET)) {
      return json({ error: "unauthorised" }, 401);
    }

    let body: SendRequest;
    try {
      body = (await request.json()) as SendRequest;
    } catch {
      return json({ error: "invalid_json" }, 400);
    }

    if (!body.to || !body.url || !body.template) {
      return json({ error: "missing_fields" }, 400);
    }

    const template =
      body.template === "invite"
        ? inviteTemplate(body.url, body.expiresInHours ?? 24)
        : body.template === "reset"
          ? resetTemplate(body.url)
          : null;

    if (!template) return json({ error: "unknown_template" }, 400);

    try {
      await send(env, body.to, template);
    } catch (error) {
      // The recipient is deliberately absent from the log line.
      console.error("relay send failed", {
        template: body.template,
        message: error instanceof Error ? error.message : String(error),
      });
      return json(
        {
          error: "send_failed",
          // The upstream reason, so a misconfigured sender or an unverified
          // destination is diagnosable. It says nothing about the recipient.
          reason: error instanceof Error ? error.message : String(error),
        },
        502,
      );
    }

    return json({ ok: true }, 200);
  },
};
