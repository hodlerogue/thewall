import { ImageResponse } from 'next/og'
import { markSvg } from '@/lib/brand/mark'

/**
 * The home-screen icon, for anyone who saves this to a phone.
 *
 * iOS will not take an SVG, so the same mark is rasterised here at build time.
 * It renders the shapes as inline SVG through a data URI rather than as
 * transformed elements: next/og lays out a CSS subset with its own transform
 * origins, and the first attempt at building the chevron from two rotated bars
 * produced a neat X — right at a glance in the source, wrong on the screen.
 *
 * iOS also applies its own rounding and no transparency, so the ground runs to
 * the edges here rather than relying on the rounded rectangle the favicon draws.
 */

export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

// Full bleed, with the glow: iOS rounds it and ignores transparency.
const MARK = markSvg({ rounded: false, glow: true })

export default function AppleIcon() {
  return new ImageResponse(
    (
      <img
        width={size.width}
        height={size.height}
        src={`data:image/svg+xml;utf8,${encodeURIComponent(MARK)}`}
        alt=""
      />
    ),
    size,
  )
}
