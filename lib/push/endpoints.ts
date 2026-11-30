/**
 * The only addresses alerts are ever sent to: the push services browsers use.
 *
 * The server POSTs to whatever a browser registered, so without this anybody
 * signed in could point it at any URL. `push_endpoint_ok` in
 * 20261110010000_push.sql holds the same pattern and refuses the rest at the
 * door; `endpoints.test.ts` keeps the two identical.
 */
export const PUSH_SERVICE =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\//

export function isPushService(endpoint: string): boolean {
  return endpoint.length <= 2048 && PUSH_SERVICE.test(endpoint)
}
