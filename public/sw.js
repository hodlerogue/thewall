/*
 * A service worker that caches nothing, on purpose.
 *
 * It exists for one reason: Chrome's install criteria have historically wanted
 * a service worker with a fetch handler before it will offer to add a site to a
 * home screen. That requirement has moved around between versions, so this is
 * the cheap way to be eligible under all of them.
 *
 * What it deliberately does NOT do is cache. Every screen here is either live
 * (posts arriving on a channel) or a few hundred bytes of text, so there is
 * nothing worth storing — and a cache-first worker on a site like this trades a
 * saving nobody would notice for the classic failure where a deploy goes out
 * and people keep running last week's JavaScript against this week's database.
 * The fetch handler is present and does not call respondWith, so the browser
 * handles every request exactly as it would with no worker at all.
 *
 * skipWaiting + claim so that when this file itself changes, the change is
 * immediate rather than waiting for every tab to close.
 */

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', () => {
  // Intentionally empty. Present so the worker counts as having one; silent so
  // the network is left alone.
})

/*
 * Alerts. The server sends only a title, a count, a tag and a path, so there
 * is nothing here about what was said or by whom, and nothing to sanitise.
 *
 * Every push shows something. A push that shows nothing is the thing Safari
 * withdraws permission for, so even an unreadable one says that a reply is
 * waiting.
 */
self.addEventListener('push', (event) => {
  let alert = {}
  try {
    alert = event.data ? event.data.json() : {}
  } catch (error) {
    alert = {}
  }
  event.waitUntil(
    self.registration.showNotification(alert.title || 'thewall', {
      body: alert.body || 'a reply is waiting',
      tag: alert.tag || 'thewall:mail',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: alert.url },
    }),
  )
})

/*
 * Tapping goes to a path on this site and nowhere else. A path that is not one
 * — another origin, `//elsewhere`, a `javascript:` URL — goes to the lobby.
 */
function sameSite(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return '/lobby'
  return url
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = sameSite(event.notification.data && event.notification.data.url)
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client && 'navigate' in client) {
          return client.navigate(path).then((moved) => (moved || client).focus()).catch(() => self.clients.openWindow(path))
        }
      }
      return self.clients.openWindow(path)
    }),
  )
})

