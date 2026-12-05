/**
 * The mark: `>_`, a prompt waiting for you to type. Icon A, as approved.
 *
 * One drawing, used everywhere a mark appears: the favicon (`app/icon.svg`,
 * a static file that must contain these exact values — `mark.test.ts` checks),
 * the home-screen icon, the manifest icons and the link-preview cards. They
 * cannot drift because they are this, not copies of it.
 *
 * Traced from the approved 1024 artwork onto a 32×32 viewBox: a filled chevron
 * with square ends, and an underscore below and to the right of its point. The
 * glyph spans x 7.8–24.4 and y 10.2–21.8, inside the inner 80% a maskable icon
 * keeps, so Android's crop never reaches it.
 *
 * Designed for 16px first, which is the size that decides it: a tab favicon is
 * smaller than most punctuation, so it is two shapes and nothing else. The
 * glow is for the large icons; at 16px a blur is only mud, so the favicon has
 * none.
 *
 * Fixed colours, not theme-aware: a favicon is chrome, not content, and its
 * one job is to look the same every time.
 */

/** The ground: the flat colour, and the soft radial falloff the large icons use. */
export const MARK_GROUND = '#14100c'
export const MARK_GROUND_CENTRE = '#171009'
export const MARK_GROUND_EDGE = '#0d0b08'

/** The amber of the approved art. */
export const MARK_INK = '#f99f3c'

/** The `>`, filled, on a 32×32 viewBox. */
export const MARK_CHEVRON = 'M7.81 10.22 L14.81 13.47 L14.81 15.44 L7.81 18.72 L7.81 16.91 L13.44 14.47 L7.81 12.03 Z'

/** The `_`, as rect attributes on the same viewBox. */
export const MARK_UNDERSCORE = 'x="16.94" y="20" width="7.5" height="1.78"'

/** The cursor every mark draws. Changing the cursor is this one line. */
export const MARK_CURSOR = MARK_UNDERSCORE

/** The link-preview cards draw the same cursor as every icon. */
export const CARD_CURSOR = MARK_CURSOR

/**
 * The mark as SVG source, for anything that rasterises it.
 *
 * `rounded` gives the ground rounded corners, for the card and the favicon;
 * the home-screen and manifest icons run it to the edges, because iOS and
 * Android apply their own masks and ignore transparency. `glow` draws a
 * blurred copy of the glyph behind it, the soft halo of the approved art.
 */
export function markSvg({ rounded = false, glow = true }: { rounded?: boolean; glow?: boolean } = {}): string {
  const glyph = `<path d="${MARK_CHEVRON}"/><rect ${MARK_CURSOR}/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs>
    <radialGradient id="ground" cx="50%" cy="50%" r="72%">
      <stop offset="0%" stop-color="${MARK_GROUND_CENTRE}"/>
      <stop offset="100%" stop-color="${MARK_GROUND_EDGE}"/>
    </radialGradient>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="0.55"/>
    </filter>
  </defs>
  <rect width="32" height="32"${rounded ? ' rx="6"' : ''} fill="url(#ground)"/>
  ${glow ? `<g fill="${MARK_INK}" opacity="0.55" filter="url(#glow)">${glyph}</g>` : ''}
  <g fill="${MARK_INK}">${glyph}</g>
</svg>`
}
