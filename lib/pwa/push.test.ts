import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRunner } from '@/lib/commands/run'
import { forgetProbe, support, turnOn } from '@/lib/pwa/push'
import { fixtureEnv, type Env, type PushState } from '@/lib/shell/env'
import { Session, type SignupApi, type Writer } from '@/lib/shell/session'
import type { Line, Location } from '@/lib/shell/types'

/*
 * Alerts, from the browser's side: who is offered them, when, and what the
 * offer must never do — hold the prompt, ask the browser after an await, or
 * come back on every post.
 */

const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/120'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari'
const MUSIC: Location = { room: 'music' }
const text = (lines: Line[]) => lines.map((l) => l.text).join('\n')

const store = new Map<string, string>()
let requestPermission: ReturnType<typeof vi.fn>
let subscription: { endpoint: string; toJSON: () => unknown; unsubscribe: ReturnType<typeof vi.fn> }
let current: typeof subscription | null

function browser(options: { ua?: string; capable?: boolean; standalone?: boolean; permission?: string } = {}) {
  store.clear()
  current = null
  subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/this',
    toJSON: () => ({ keys: { p256dh: 'k', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true),
  }
  const capable = options.capable ?? true
  const registration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: vi.fn(async () => (current = subscription)),
    },
  }
  requestPermission = vi.fn(async () => 'granted')
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  })
  vi.stubGlobal('navigator', {
    userAgent: options.ua ?? ANDROID,
    maxTouchPoints: 5,
    standalone: options.standalone,
    ...(capable ? { serviceWorker: { ready: Promise.resolve(registration) } } : {}),
  })
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: options.standalone === true }),
    navigator: { standalone: options.standalone },
    addEventListener: () => {},
    ...(capable ? { PushManager: function PushManager() {}, Notification: {} } : {}),
  })
  vi.stubGlobal('Notification', { permission: options.permission ?? 'default', requestPermission })
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ready: true })))
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U')
  forgetProbe()
}

function site(state: PushState | null = { verified: true, devices: 0, thisDevice: false }) {
  const calls: string[] = []
  const env: Env = {
    ...fixtureEnv(),
    pushState: async () => state,
    pushSubscribe: async () => (calls.push('subscribe'), { ok: true as const, replaced: false }),
    pushUnsubscribe: async () => void calls.push('unsubscribe'),
    pushOffEverywhere: async () => void calls.push('everywhere'),
    pushTouch: async () => void calls.push('touch'),
  }
  const writer: Writer = {
    post: async () => 7,
    reply: async () => 2,
    rename: async (name) => ({ ok: true as const, name }),
  }
  const signup = { logout: async () => ({ ok: true as const }) } as unknown as SignupApi
  const session = new Session(signup, writer, 'ryan')
  return { run: createRunner(env, ['commons'], session), calls, session }
}

beforeEach(() => browser())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('which devices can have alerts', () => {
  it('a browser with push can', () => {
    expect(support()).toBe('ready')
  })

  it('an iphone in safari needs the home screen first', () => {
    browser({ ua: IPHONE, capable: false })
    expect(support()).toBe('home-screen')
  })

  it('an iphone on the home screen without push is too old', () => {
    browser({ ua: IPHONE, capable: false, standalone: true })
    expect(support()).toBe('none')
  })
})

describe('the offer', () => {
  it('comes after something that can be answered', async () => {
    const { run } = site()
    const out = text((await run('say hello', MUSIC)).lines)
    expect(out).toContain('want an alert on this device when somebody answers you? y or n.')
  })

  it('never after commons, where nothing can be answered', async () => {
    const { run } = site()
    expect(text((await run('say hello', { room: 'commons' })).lines)).not.toContain('y or n')
  })

  it('never to somebody who has not followed their key', async () => {
    const { run } = site({ verified: false, devices: 0, thisDevice: false })
    expect(text((await run('say hello', MUSIC)).lines)).not.toContain('y or n')
  })

  it('only once per device', async () => {
    const { run } = site()
    await run('say hello', MUSIC)
    await run('n', MUSIC)
    expect(text((await run('say again', MUSIC)).lines)).not.toContain('y or n')
  })

  it('not on a device that already has alerts', async () => {
    const { run } = site({ verified: true, devices: 1, thisDevice: true })
    expect(text((await run('say hello', MUSIC)).lines)).not.toContain('y or n')
  })

  it('not after the sentence held across signup', async () => {
    const { session } = site()
    await session.write(MUSIC, 'held', { echoed: false })
    expect(session.takeSaid()).toBe(false)
  })

  it('does not capture the next command', async () => {
    const { run, calls } = site()
    await run('say hello', MUSIC)
    const look = await run('look', MUSIC)
    expect(text(look.lines)).toContain('music is for')
    // And the offer is gone: y is just an unknown word now.
    expect(text((await run('y', MUSIC)).lines)).toMatch(/i don’t know "y"/)
    expect(calls).not.toContain('subscribe')
  })

  it('asks the browser on y, before anything is awaited', async () => {
    const { run, calls } = site()
    await run('say hello', MUSIC)
    const pending = run('y', MUSIC)
    // Synchronously, from the key press: Safari will not show the question later.
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(text((await pending).lines)).toContain('alerts are on for this device.')
    expect(calls).toContain('subscribe')
  })

  it('takes no for an answer', async () => {
    const { run } = site()
    await run('say hello', MUSIC)
    expect(text((await run('n', MUSIC)).lines)).toContain('notify push on, if you change your mind')
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('on an iphone in safari, explains the home screen instead of asking', async () => {
    browser({ ua: IPHONE, capable: false })
    const { run } = site()
    const out = text((await run('say hello', MUSIC)).lines)
    expect(out).toMatch(/add to home screen/)
    expect(out).toMatch(/ios 16\.4/)
    expect(out).not.toContain('y or n')
  })

  it('not where this deploy cannot send them', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ready: false })))
    forgetProbe()
    const { run } = site()
    expect(text((await run('say hello', MUSIC)).lines)).not.toContain('y or n')
  })
})

describe('notify, for alerts', () => {
  it('notify push on asks the browser synchronously too', async () => {
    const { run } = site()
    await run('notify', MUSIC) // learns whether alerts exist, as boot does
    const pending = run('notify push on', MUSIC)
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(text((await pending).lines)).toContain('alerts are on for this device.')
  })

  it('says when the browser has been told no', async () => {
    browser({ permission: 'denied' })
    requestPermission.mockResolvedValue('denied')
    const { run } = site()
    await run('notify', MUSIC)
    expect(text((await run('notify push on', MUSIC)).lines)).toContain('blocked')
  })

  it('notify push off is this device only', async () => {
    const { run, calls } = site()
    current = subscription
    expect(text((await run('notify push off', MUSIC)).lines)).toContain('alerts are off for this device.')
    expect(calls).toEqual(['unsubscribe'])
    expect(subscription.unsubscribe).toHaveBeenCalled()
  })

  it('notify off stops every device, notify email off only the email', async () => {
    const first = site()
    await first.run('notify email off', MUSIC)
    expect(first.calls).not.toContain('everywhere')
    const second = site()
    expect(text((await second.run('notify off', MUSIC)).lines)).toContain('no alerts on any device')
    expect(second.calls).toContain('everywhere')
  })

  it('notify on brings back the email, not alerts', async () => {
    const { run, calls } = site()
    await run('notify on', MUSIC)
    expect(calls).not.toContain('subscribe')
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('notify reports this device', async () => {
    const { run } = site({ verified: true, devices: 2, thisDevice: true })
    const out = text((await run('notify', MUSIC)).lines)
    expect(out).toContain('alerts: on for this device')
    expect(out).toContain('and on 1 other device.')
  })
})

describe('logout', () => {
  it('takes this device off before signing out', async () => {
    const { run, calls } = site()
    current = subscription
    await run('logout', MUSIC)
    expect(calls).toEqual(['unsubscribe'])
  })
})

describe('turnOn without a key in the build', () => {
  it('says alerts are not switched on, and never asks the browser', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '')
    forgetProbe()
    expect(text(await turnOn(fixtureEnv()))).toContain('aren’t switched on')
    expect(requestPermission).not.toHaveBeenCalled()
  })
})
