import { useSyncExternalStore } from "react";

export const THEME_MODES = ["light", "dark", "system"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

const STORAGE_KEY = "dht-atlas-theme";
const listeners = new Set<() => void>();
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function read(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

/** Applies the resolved theme to <html>, matching the inline head script. */
function apply(mode: ThemeMode): void {
  const dark = mode === "dark" || (mode === "system" && media().matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function setThemeMode(mode: ThemeMode): void {
  try {
    if (mode === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* storage unavailable: the choice still applies for this session */
  }
  apply(mode);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Following the system means reacting to it changing mid-session.
  const onMedia = () => {
    if (read() === "system") apply("system");
    listener();
  };
  const mq = media();
  mq.addEventListener("change", onMedia);
  return () => {
    listeners.delete(listener);
    mq.removeEventListener("change", onMedia);
  };
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribe, read, () => "system" as const);
}
