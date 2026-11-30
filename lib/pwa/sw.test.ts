import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

/*
 * The service worker's two alert handlers, run as the browser would run them.
 * Every push must show something, and a tap may only go somewhere on this site.
 */

function worker(windows: unknown[] = []) {
  const handlers = new Map<string, (event: unknown) => void>()
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => handlers.set(type, fn),
    skipWaiting: () => {},
    registration: { showNotification: vi.fn(async () => {}) },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: vi.fn(async (_url: string) => null) },
  }
  runInNewContext(readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8'), { self })
  return { self, handlers }
}

async function fire(handler: ((event: unknown) => void) | undefined, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve()
  handler?.({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) })
  await pending
}

describe('an alert arriving', () => {
  it('shows what the server sent, one per thread', async () => {
    const { self, handlers } = worker()
    const alert = { title: 'thewall', body: 'one reply is waiting', tag: 'thewall:music/12', url: '/music/12' }
    await fire(handlers.get('push'), { data: { json: () => alert } })
    expect(self.registration.showNotification).toHaveBeenCalledWith(
      'thewall',
      expect.objectContaining({ body: 'one reply is waiting', tag: 'thewall:music/12', data: { url: '/music/12' } }),
    )
  })

  it('still shows something when it cannot be read', async () => {
    const { self, handlers } = worker()
    await fire(handlers.get('push'), { data: { json: () => { throw new Error('garbled') } } })
    expect(self.registration.showNotification).toHaveBeenCalledWith('thewall', expect.objectContaining({ body: 'a reply is waiting' }))
  })
})

describe('tapping one', () => {
  const tap = async (url: unknown) => {
    const { self, handlers } = worker()
    await fire(handlers.get('notificationclick'), { notification: { close: () => {}, data: { url } } })
    return self.clients.openWindow.mock.calls[0]?.[0]
  }

  it('opens the thread', async () => {
    expect(await tap('/music/12')).toBe('/music/12')
  })

  it('never leaves the site', async () => {
    for (const bad of ['https://evil.example/', '//evil.example/x', 'javascript:alert(1)', undefined, 42]) {
      expect(await tap(bad), String(bad)).toBe('/lobby')
    }
  })

  it('uses a window that is already open', async () => {
    const open = { focus: vi.fn(async () => open), navigate: vi.fn(async () => open) }
    const { self, handlers } = worker([open])
    await fire(handlers.get('notificationclick'), { notification: { close: () => {}, data: { url: '/music/12' } } })
    expect(open.navigate).toHaveBeenCalledWith('/music/12')
    expect(open.focus).toHaveBeenCalled()
    expect(self.clients.openWindow).not.toHaveBeenCalled()
  })
})
