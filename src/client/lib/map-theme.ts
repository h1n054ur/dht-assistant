/**
 * Convert CSS theme tokens to the RGB values used by the globe.
 *
 * Reading from the stylesheet rather than duplicating the palette keeps one
 * source of truth: changing a token in app.css changes the map with it.
 */
const MAP_TOKENS = [
  "--color-map-sea",
  "--color-journey",
  "--color-map-land",
  "--color-map-coast",
  "--color-accent",
  "--color-ink",
  "--color-ink-muted",
  "--color-surface",
  "--color-border",
  // Terrain. Read from the stylesheet like everything else so the dark theme
  // reaches the map rather than stopping at the UI around it.
  "--color-relief-0",
  "--color-relief-1",
  "--color-relief-2",
  "--color-relief-3",
  "--color-relief-4",
  "--color-relief-5",
  "--color-relief-6",
  "--color-relief-7",
  "--color-shade",
  "--color-shade-lit",
  "--color-shade-accent",
  "--color-sky",
  "--color-sky-horizon",
  "--color-sky-fog",
  "--color-sun",
] as const;

export type MapToken = (typeof MAP_TOKENS)[number];
export type MapPalette = Record<MapToken, string>;

/**
 * Resolve any CSS colour to plain `rgb()`.
 *
 * The obvious approach -- assign the value and read getComputedStyle back --
 * does not work. A colour's computed value preserves its colour function, so
 * `oklch(...)` in gives `oklch(...)` out. Canvas `fillStyle` returns it
 * unchanged too.
 *
 * `color-mix(in srgb, X 100%, X)` forces the browser to resolve into sRGB and
 * yields `color(srgb r g b)` with 0-1 channels, which converts to rgb() by
 * arithmetic. The browser still does the colour science; we only read it out.
 */
function toRgb(value: string, probe: HTMLElement): string {
  if (!value) return "rgb(0, 0, 0)";
  probe.style.color = "";
  probe.style.color = `color-mix(in srgb, ${value} 100%, ${value})`;
  const computed = getComputedStyle(probe).color;

  // Channels can be negative or above 1: an oklch colour outside the sRGB
  // gamut resolves to out-of-range coordinates rather than being clamped for
  // us. --color-accent is one, and a regex without the minus sign silently
  // sent it to the fallback grey.
  const srgb = computed.match(
    /^color\(srgb\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/,
  );
  if (srgb) {
    const channel = (n: string) =>
      Math.max(0, Math.min(255, Math.round(Number(n) * 255)));
    return `rgb(${channel(srgb[1]!)}, ${channel(srgb[2]!)}, ${channel(srgb[3]!)})`;
  }
  // Already rgb()/rgba() in browsers that resolve differently.
  if (computed.startsWith("rgb")) return computed;

  // Report the unresolved token before falling back to grey.
  console.warn(`map-theme: could not resolve "${value}" to rgb (got "${computed}")`);
  return "rgb(127, 127, 127)";
}

export function readMapPalette(): MapPalette {
  const root = getComputedStyle(document.documentElement);
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  try {
    return Object.fromEntries(
      MAP_TOKENS.map((token) => [
        token,
        toRgb(root.getPropertyValue(token).trim(), probe),
      ]),
    ) as MapPalette;
  } finally {
    probe.remove();
  }
}
