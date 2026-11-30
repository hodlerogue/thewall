/**
 * The daily email, once a day.
 *
 * Nothing used to call /api/digest: GOING-LIVE said to point a scheduler at it,
 * and none was. This is that scheduler. 15:00 UTC is 8:00 in Phoenix all year,
 * since Arizona keeps no daylight saving time.
 *
 * The secret comes from the environment and goes only into the request header.
 * Without it the route is off anyway, so this does nothing.
 *
 * Netlify runs scheduled functions on the published production deploy only.
 */
export default async (): Promise<Response> => {
  const secret = process.env.DIGEST_SECRET
  const site = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL
  if (!secret || !site) return new Response(null, { status: 204 })

  const response = await fetch(`${site.replace(/\/$/, '')}/api/digest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}` },
  })
  return new Response(null, { status: response.ok ? 204 : 502 })
}

export const config = { schedule: '0 15 * * *' }
