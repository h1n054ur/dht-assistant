import {
  ComputerDesktopIcon,
  MoonIcon,
  SunIcon,
} from "@heroicons/react/20/solid";
import type { ComponentType, SVGProps } from "react";
import { setThemeMode, THEME_MODES, useThemeMode } from "@/client/lib/theme";
import { m } from "@/client/paraglide/messages.js";

/**
 * A segmented control rather than a two-state switch. The theme has three
 * settings, and "follow the system" is not the off position of anything -- it
 * is its own choice, so it gets its own segment.
 *
 * Structure follows the Tailwind Plus icon-only button group; the palette is
 * ours, because the hardcoded gray/indigo of the source would not survive a
 * class-based dark mode.
 */
const icons: Record<
  (typeof THEME_MODES)[number],
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  light: SunIcon,
  dark: MoonIcon,
  system: ComputerDesktopIcon,
};

const labels: Record<(typeof THEME_MODES)[number], () => string> = {
  light: m.theme_light,
  dark: m.theme_dark,
  system: m.theme_system,
};

export function ThemeSwitcher() {
  const mode = useThemeMode();

  return (
    <div
      role="group"
      aria-label={m.theme_label()}
      className="isolate inline-flex rounded-md border border-border bg-surface p-0.5"
    >
      {THEME_MODES.map((option) => {
        const Icon = icons[option];
        const selected = mode === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={selected}
            title={labels[option]()}
            onClick={() => setThemeMode(option)}
            className={`relative inline-flex items-center rounded-[5px] px-2 py-1.5 transition-colors focus:z-10 ${
              selected
                ? "bg-accent text-accent-ink"
                : "text-ink-muted hover:bg-surface-raised hover:text-ink"
            }`}
          >
            <span className="sr-only">{labels[option]()}</span>
            <Icon aria-hidden="true" className="size-4" />
          </button>
        );
      })}
    </div>
  );
}
