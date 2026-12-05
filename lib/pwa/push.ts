/**
 * Alerts on this device, from the browser's side.
 *
 * The database decides who is owed one and the server sends it. This file only
 * asks the person, asks the browser, and tells the database which device said
 * yes. Everything degrades to saying nothing: a browser that cannot do alerts,
 * a deploy without keys, and a database without the migration all look the
 * same from here, which is that nobody is ever offered them.
 */

import { installed, isIOS } from '@/lib/pwa/install'
import type { Session } from '@/lib/shell/session'
import type { Env } from '@/lib/shell/env'
import type { Line } from '@/lib/shell/types'

/** Asked once per device, the same way `install` suggests itself once. */
const ASKED_KEY = 'thewall.alerts.asked'

/**
 * `ready` can ask. `home-screen` is an iPhone in Safari, where alerts only exist
 * for a site added to the home screen. `none` is everything else that cannot.
 */
export type Support = 'ready' | 'home-screen' | 'none'

export function support(): Support {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'none'
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (capable) return 'ready'
  if (isIOS() && !installed()) return 'home-screen'
  return 'none'
}

/** Read at call time; Next writes the literal in at build. */
function publicKey(): string {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
}

let ready: boolean | null = null
let probing: Promise<boolean> | null = null

/**
 * Whether this deploy can send alerts: keys set and the migration applied.
 * Asked once per page, because the answer is needed synchronously later.
 */
export function probe(): Promise<boolean> {
  if (!publicKey()) {
    ready = false
    return Promise.resolve(false)
  }
  probing ??= fetch('/api/push/status', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : { ready: false }))
    .then((body: { ready?: boolean }) => (ready = body.ready === true))
    .catch(() => (ready = false))
  return probing
}

/** Tests only: forget the probe's answer. */
export function forgetProbe(): void {
  ready = null
  probing = null
}

function asked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) !== null
  } catch {
    // Private browsing. Better never to ask than to ask on every post.
    return true
  }
}

function remember(): void {
  try {
    localStorage.setItem(ASKED_KEY, '1')
  } catch {
    // Nowhere to write it; asked() already says yes in that case.
  }
}

const wait = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))

/** The worker, if there is one. It is registered at boot and may never be ready. */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  return Promise.race([navigator.serviceWorker.ready, wait(4_000)])
}

async function thisDevice(): Promise<PushSubscription | null> {
  if (support() !== 'ready') return null
  const worker = await registration()
  return worker ? worker.pushManager.getSubscription() : null
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
  return bytes
}

const NOT_YET: Line[] = [{ text: 'push notifications aren’t switched on here yet.', tone: 'faint' }]

const HOME_SCREEN: Line[] = [
  {
    text: 'on an iphone, push notifications need this on your home screen first (ios 16.4 or later):',
    tone: 'faint',
  },
  {
    text: 'share (inside ⋯ on newer iphones), then add to home screen. open it from there, sign in with login, and type notify push on.',
    tone: 'faint',
  },
]

/**
 * Where this browser keeps the switch for notifications, in a phrase that can
 * follow "to allow them:". A site cannot open that switch or ask again once it
 * has been refused, so this is the only useful thing left to say.
 */
function howToAllow(): string {
  if (isIOS()) return 'settings › notifications › typd, and turn on allow notifications'
  if (typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent)) {
    return 'tap the icon left of the address, then permissions, and turn notifications on'
  }
  return 'click the icon left of the address and set notifications to allow'
}

/** The browser said no, or says no without asking. Not the person: they said y. */
function blocked(): Line[] {
  return [
    { text: 'your browser is blocking notifications for typd.run, so it won’t ask.', tone: 'faint' },
    { text: `to allow them: ${howToAllow()}. then type notify push on.`, tone: 'faint' },
  ]
}

/**
 * Asked, and no answer came back. That is a dismissed prompt, or a browser that
 * quietly declined to show one — and from a page the two look identical, so
 * this says both rather than guess.
 */
function unanswered(): Line[] {
  return [
    { text: 'the browser gave no answer, so push notifications are still off.', tone: 'faint' },
    {
      text: `if it didn’t ask, it’s holding notifications back for this site. to allow them: ${howToAllow()}. then type notify push on.`,
      tone: 'faint',
    },
  ]
}

/** A browser that cannot have alerts at all, said for the one case with a fix. */
function cannot(): Line[] {
  return isIOS()
    ? [{ text: 'push notifications on an iphone need ios 16.4 or later.', tone: 'faint' }]
    : [{ text: 'this browser can’t show push notifications. a current chrome, edge, firefox or safari can.', tone: 'faint' }]
}

/**
 * Turn alerts on for this device.
 *
 * The browser's question is asked before anything is awaited, and that order is
 * the point: Safari only shows it straight after a key press, and anything
 * awaited first can lose the press. So the runner reaches here synchronously
 * from the Enter that typed `y` or `notify push on`.
 */
export async function turnOn(env: Env): Promise<Line[]> {
  const where = support()
  if (where === 'home-screen') return HOME_SCREEN
  if (where === 'none') return cannot()
  if (ready !== true) return NOT_YET
  // Refused before: the browser will not ask, so neither do we.
  if (Notification.permission === 'denied') return blocked()

  const answer =
    Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission()
  const permission = await answer
  remember()

  if (permission === 'denied') return blocked()
  if (permission !== 'granted') return unanswered()

  const worker = await registration()
  if (!worker) return [{ text: 'couldn’t set up push notifications in this browser just now. try again in a moment.', tone: 'error' }]

  let subscription = await worker.pushManager.getSubscription()
  subscription ??= await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey()),
  })
  const keys = subscription.toJSON().keys ?? {}
  const result = await env.pushSubscribe({
    endpoint: subscription.endpoint,
    key: keys.p256dh ?? '',
    auth: keys.auth ?? '',
  })
  if (!result.ok) {
    await subscription.unsubscribe().catch(() => false)
    return [{ text: result.reason, tone: 'error' }]
  }

  return [
    { text: 'push notifications are on for this device.', tone: 'accent' },
    { text: 'they say who answered and where, never what. notify push off stops them.', tone: 'faint' },
    ...(result.replaced
      ? [{ text: 'that made six devices, so the one used longest ago stopped getting notifications.', tone: 'faint' as const }]
      : []),
  ]
}

/** Off for this device only. */
export async function turnOffHere(env: Env): Promise<Line[]> {
  const subscription = await thisDevice()
  if (!subscription) return [{ text: 'push notifications weren’t on for this device.', tone: 'faint' }]
  await env.pushUnsubscribe(subscription.endpoint)
  await subscription.unsubscribe().catch(() => false)
  return [{ text: 'push notifications are off for this device.', tone: 'accent' }]
}

/** `notify off`: every device, and this one's browser side too. */
export async function turnOffEverywhere(env: Env): Promise<void> {
  await env.pushOffEverywhere()
  const subscription = await thisDevice().catch(() => null)
  await subscription?.unsubscribe().catch(() => false)
}

/**
 * `logout`: this device stops getting alerts for whoever is leaving it.
 * Bounded, because signing out must never hang on a push service.
 */
export async function forgetThisDevice(env: Env): Promise<void> {
  const work = (async () => {
    const subscription = await thisDevice()
    if (!subscription) return
    await env.pushUnsubscribe(subscription.endpoint)
    await subscription.unsubscribe().catch(() => false)
  })().catch(() => {})
  await Promise.race([work, wait(4_000)])
}

/** What `notify` says about alerts, or nothing where they cannot exist. */
export async function deviceLines(env: Env): Promise<Line[]> {
  const where = support()
  if (!(await probe())) return []
  // Only an iphone has an answer worth giving; other browsers that cannot have
  // alerts are not told about them.
  if (where === 'none') return isIOS() ? [{ text: 'push notifications: this iphone needs ios 16.4 or later.', tone: 'faint' }] : []
  if (where === 'home-screen') return [{ text: 'push notifications: on an iphone, add this to your home screen first.', tone: 'faint' }]
  if (Notification.permission === 'denied') {
    return [
      { text: 'push notifications: blocked by this browser for typd.run.', tone: 'faint' },
      { text: `to allow them: ${howToAllow()}. then type notify push on.`, tone: 'faint' },
    ]
  }
  const subscription = await thisDevice()
  const state = await env.pushState(subscription?.endpoint ?? null)
  if (!state) return []
  const others = state.devices - (state.thisDevice ? 1 : 0)
  return [
    state.thisDevice
      ? { text: 'push notifications: on for this device. notify push off stops them here.', tone: 'faint' }
      : { text: 'push notifications: off for this device. notify push on asks.', tone: 'faint' },
    ...(others > 0
      ? [{ text: `and on ${others} other ${others === 1 ? 'device' : 'devices'}.`, tone: 'faint' as const }]
      : []),
  ]
}

/** On arriving with a name: learn whether alerts exist, and mark this device used. */
export async function wake(env: Env): Promise<void> {
  if (support() === 'none' || !(await probe())) return
  const subscription = await thisDevice().catch(() => null)
  if (subscription) await env.pushTouch(subscription.endpoint).catch(() => {})
}

/**
 * The offer, after somebody says something that can be answered.
 *
 * Asked by us first, in one line, because the browser's own question is close
 * to one-shot: refuse it and the site can never ask again. Anything typed that
 * is not y or n carries on as itself. Once per device, never to anybody who has
 * not followed their key, and never twice to a device that already has alerts.
 */
export async function offerAfterSaying(env: Env, session: Session): Promise<Line[]> {
  const where = support()
  if (where === 'none' || asked()) return []
  if (where === 'ready' && Notification.permission === 'denied') return []
  if (!(await probe())) return []

  const subscription = await thisDevice().catch(() => null)
  const state = await env.pushState(subscription?.endpoint ?? null)
  if (!state?.verified) return []
  remember()
  if (state.thisDevice) return []

  if (where === 'home-screen') {
    return [{ text: '' }, { text: 'want a push notification when somebody answers you?', tone: 'accent' }, ...HOME_SCREEN]
  }

  session.offer(
    () => turnOn(env),
    () => [{ text: 'no push notifications, then. notify push on, if you change your mind.', tone: 'faint' }],
  )
  return [
    { text: '' },
    { text: 'want a push notification on this device when somebody answers you? y or n.', tone: 'accent' },
    { text: 'it says who and where, never what. anything else you type just carries on.', tone: 'faint' },
  ]
}
