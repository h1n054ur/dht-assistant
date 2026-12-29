import { CheckCircleIcon, EyeIcon, EyeSlashIcon } from "@heroicons/react/20/solid";
import { useId, useState } from "react";
import { m } from "@/client/paraglide/messages.js";

/**
 * Password entry with a reveal toggle, a strength meter and an explicit
 * checklist.
 *
 * The checklist matters more than the meter: "weak" tells someone their
 * password is not good enough without telling them what would fix it. The four
 * checks mirror the rules the server actually enforces, so the guidance cannot
 * promise something the server then rejects.
 */
export interface StrengthResult {
  level: "weak" | "fair" | "good" | "strong";
  score: number;
  checks: {
    length: boolean;
    lowercase: boolean;
    uppercase: boolean;
    digit: boolean;
  };
}

export function passwordStrength(pwd: string): StrengthResult {
  const checks = {
    length: pwd.length >= 8,
    lowercase: /[a-z]/.test(pwd),
    uppercase: /[A-Z]/.test(pwd),
    digit: /[0-9]/.test(pwd),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const level =
    score <= 1 ? "weak" : score === 2 ? "fair" : score === 3 ? "good" : "strong";
  return { level, score, checks };
}

const LEVEL_LABEL: Record<StrengthResult["level"], () => string> = {
  weak: m.pw_weak,
  fair: m.pw_fair,
  good: m.pw_good,
  strong: m.pw_strong,
};

/** Ramp from danger to accent: one dimension, four steps, no traffic lights. */
const LEVEL_BAR: Record<StrengthResult["level"], string> = {
  weak: "w-1/4 bg-danger",
  fair: "w-2/4 bg-danger/70",
  good: "w-3/4 bg-accent/70",
  strong: "w-full bg-accent",
};

const fieldClass =
  "block w-full rounded-md bg-canvas px-3 py-1.5 pe-10 text-base text-ink outline-1 -outline-offset-1 outline-border focus:outline-2 focus:-outline-offset-2 focus:outline-accent sm:text-sm/6";

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete = "new-password",
  showStrength = false,
  required = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  showStrength?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const strength = passwordStrength(value);

  const checks: [boolean, string][] = [
    [strength.checks.length, m.pw_check_length()],
    [strength.checks.lowercase, m.pw_check_lower()],
    [strength.checks.uppercase, m.pw_check_upper()],
    [strength.checks.digit, m.pw_check_digit()],
  ];

  return (
    <div>
      <label htmlFor={id} className="block text-sm/6 font-medium text-ink">
        {label}
      </label>
      <div className="relative mt-2">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required={required}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={fieldClass}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? m.pw_hide() : m.pw_show()}
          className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-ink-muted hover:text-ink"
        >
          {visible ? (
            <EyeSlashIcon aria-hidden="true" className="size-5" />
          ) : (
            <EyeIcon aria-hidden="true" className="size-5" />
          )}
        </button>
      </div>

      {showStrength && value.length > 0 ? (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <div
              className="h-1 flex-1 overflow-hidden rounded-full bg-surface-raised"
              role="meter"
              aria-label={m.pw_strength()}
              aria-valuenow={strength.score}
              aria-valuemin={0}
              aria-valuemax={4}
              aria-valuetext={LEVEL_LABEL[strength.level]()}
            >
              <div
                className={`h-full rounded-full transition-all ${LEVEL_BAR[strength.level]}`}
              />
            </div>
            <span className="text-xs text-ink-muted">
              {LEVEL_LABEL[strength.level]()}
            </span>
          </div>

          <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
            {checks.map(([met, text]) => (
              <li
                key={text}
                className={`flex items-center gap-1.5 text-xs ${met ? "text-ink" : "text-ink-muted"}`}
              >
                <CheckCircleIcon
                  aria-hidden="true"
                  className={`size-3.5 shrink-0 ${met ? "text-accent" : "text-border"}`}
                />
                {text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
