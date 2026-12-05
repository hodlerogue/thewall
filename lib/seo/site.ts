/**
 * The one canonical address, for everything that has to name it: metadata,
 * the sitemap, robots, and the link-preview cards.
 *
 * `NEXT_PUBLIC_SITE_URL` when it is set, typd.run when it is not. Read with a
 * literal `process.env.X` so Next writes the value in at build. Before this
 * there were four copies of the same fallback, and a card that wrote its domain
 * out by hand — which is how one can come to name a host the site is not on.
 */
export const DEFAULT_SITE = 'https://typd.run'

export function canonicalOrigin(value: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string {
  try {
    return new URL(value || DEFAULT_SITE).origin
  } catch {
    return DEFAULT_SITE
  }
}

/** The same address without its scheme, the way a card or a sentence shows it. */
export function canonicalHost(value: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string {
  return new URL(canonicalOrigin(value)).host
}
