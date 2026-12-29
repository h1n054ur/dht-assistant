/**
 * The arrowhead: heroicons' solid play triangle, which is already in the app.
 *
 * Drawn as a data URL rather than an icon file. Cesium wants an image, the
 * atlas already ships this glyph for the scrubber's play button, and inventing
 * a second arrow so the map could have its own would be one more thing to keep
 * in step with the theme.
 *
 * Rotated to point up rather than right, because a billboard's rotation is
 * measured from north in the screen-space maths that aims it.
 */
const TRIANGLE =
  "M4.5 5.653c0-1.427 1.529-2.33 2.779-1.643l11.54 6.347c1.295.712 1.295 2.573 0 " +
  "3.286L7.28 19.99c-1.25.687-2.779-.217-2.779-1.643V5.653Z";

export function arrowImage(fill: string, outline: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="32" height="32">` +
    `<g transform="rotate(-90 12 12)">` +
    `<path d="${TRIANGLE}" fill="${fill}" stroke="${outline}" stroke-width="1.5" ` +
    `stroke-linejoin="round"/>` +
    `</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
