/**
 * Telling the administrator that somebody signed in.
 *
 * This is an audit signal, not a feature of the product: nobody signing in
 * sees it, and nothing about the sign-in depends on it. That imposes one hard
 * rule -- **it must never be able to break or delay a sign-in**. Every call is
 * fire-and-forget behind its own timeout, and a webhook that is down, slow or
 * misconfigured produces a log line and nothing else.
 *
 * The webhook URL is a credential: anyone holding it can post into the
 * channel. It lives in the environment, never in the repository.
 */
import type { ServerEnv } from "../env";

/** Discord rejects the whole payload over 6000 characters across all embeds. */
const FIELD_MAX = 300;

const clip = (value: string, max = FIELD_MAX) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/**
 * A user agent, shortened to the part a person reads.
 *
 * The full string is ~130 characters of version numbers that make the embed
 * unreadable. What an administrator actually wants from it is "a browser, on a
 * platform" -- enough to notice that an account signed in from something it
 * has never signed in from before.
 */
function describeAgent(agent: string | null | undefined): string {
  if (!agent) return "unknown";
  const platform =
    /Windows NT/.test(agent) ? "Windows"
    : /Macintosh|Mac OS X/.test(agent) ? "macOS"
    : /Android/.test(agent) ? "Android"
    : /iPhone|iPad|iOS/.test(agent) ? "iOS"
    : /Linux/.test(agent) ? "Linux"
    : "unknown platform";
  // Order matters: Edge and Chrome both claim Safari, Chrome claims Safari.
  const browser =
    /Edg\//.test(agent) ? "Edge"
    : /OPR\//.test(agent) ? "Opera"
    : /Firefox\//.test(agent) ? "Firefox"
    : /Chrome\//.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari"
    : /HeadlessChrome|Playwright|curl|bot/i.test(agent) ? "automated client"
    : "unknown browser";
  return `${browser} on ${platform}`;
}

/** Skip addresses on the configured exclusion list. */
function isMuted(env: ServerEnv, email: string | null): boolean {
  const list = env.DISCORD_NOTIFY_SKIP_EMAILS;
  if (!list || !email) return false;
  const target = email.trim().toLowerCase();
  return list
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .some((entry) => entry.length > 0 && entry === target);
}

export interface SignInNotice {
  name: string | null;
  email: string | null;
  userId: string;
  role: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  at: Date;
}

/**
 * Post one sign-in to Discord as an embed.
 *
 * Returns nothing and rejects never. Callers are not expected to await it.
 */
export function notifySignIn(env: ServerEnv, notice: SignInNotice): void {
  const url = env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  if (isMuted(env, notice.email)) return;

  const who = notice.name?.trim() || notice.email || notice.userId;
  // Discord renders <t:unix:F> in the reader's own timezone.
  const unix = Math.floor(notice.at.getTime() / 1000);

  const payload = {
    username: "DHT Atlas",
    embeds: [
      {
        title: "Sign-in",
        // A calm green: this is routine, and colouring routine events like
        // alarms is how real alarms stop being noticed.
        color: 0x3f9d6b,
        author: { name: clip(who, 200) },
        fields: [
          { name: "Email", value: clip(notice.email ?? "—", 200), inline: true },
          { name: "Role", value: notice.role ?? "user", inline: true },
          { name: "When", value: `<t:${unix}:F>\n<t:${unix}:R>`, inline: false },
          { name: "IP", value: notice.ipAddress || "not recorded", inline: true },
          { name: "Client", value: describeAgent(notice.userAgent), inline: true },
        ],
        footer: { text: new URL(env.PUBLIC_URL).host },
        timestamp: notice.at.toISOString(),
      },
    ],
  };

  // No await: a sign-in must not wait on Discord, and must not fail with it.
  void (async () => {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        console.warn(
          `sign-in notice rejected by Discord: ${response.status} ${response.statusText}`,
        );
      }
    } catch (error) {
      console.warn("sign-in notice failed:", error);
    }
  })();
}
