/**
 * The hourly backstop for alerts.
 *
 * The database signals a reply the moment it lands, but pg_net does not retry,
 * so a signal sent while the site is deploying is lost. This asks the same
 * public route once an hour, and `claim_pushes` picks up anything from the last
 * two hours that was missed. It is not how alerts are normally sent.
 *
 * Netlify runs scheduled functions on the published production deploy only.
 */
export default async (): Promise<Response> => {
  const site = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL
  if (!site) return new Response('no site address', { status: 500 })
  const response = await fetch(`${site.replace(/\/$/, '')}/api/push/kick`, { method: 'POST' })
  return new Response(null, { status: response.ok || response.status === 503 ? 204 : 502 })
}

export const config = { schedule: '@hourly' }
