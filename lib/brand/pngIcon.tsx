import { ImageResponse } from 'next/og'
import { markSvg } from '@/lib/brand/mark'

/**
 * The mark as a PNG at whatever size a manifest asks for.
 *
 * A manifest wants 192 and 512, and it wants PNG: SVG icons in a manifest are
 * accepted by some browsers and quietly ignored by others, which for an install
 * icon means finding out on somebody else's phone.
 *
 * Drawn through a data URI rather than as elements, for the reason
 * `app/apple-icon.tsx` records: next/og lays out a CSS subset with its own
 * transform origins, and building the chevron from two rotated bars renders a
 * neat X — correct-looking in the source and wrong on the screen.
 */
export function pngIcon(size: number): ImageResponse {
  // Full bleed, so the same file serves `any` and `maskable`: the glyph and
  // its glow sit inside the inner 80% that a maskable crop keeps.
  const mark = markSvg({ rounded: false, glow: true })

  return new ImageResponse(
    (
      <img
        width={size}
        height={size}
        src={`data:image/svg+xml;utf8,${encodeURIComponent(mark)}`}
        alt=""
      />
    ),
    { width: size, height: size },
  )
}
