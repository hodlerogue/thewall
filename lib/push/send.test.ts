import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PUSH_SERVICE, isPushService } from '@/lib/push/endpoints'
import { alertFor } from '@/lib/push/message'
import { pushKeys, sendDue, type Claim, type Transport } from '@/lib/push/send'

/*
 * The sender. It never decides who is owed an alert — `claim_pushes` does, and
 * the database tests cover that — so what is tested here is what it says, where
 * it is allowed to send, and what it does with each answer.
 */

const KEYS = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:x@example.org' }
const FCM = 'https://fcm.googleapis.com/fcm/send/abc'
const APPLE = 'https://web.push.apple.com/xyz'

function claim(extra: Partial<Claim> = {}): Claim {
  return {
    profile_id: 'p',
    post_id: 42,
    room: 'music',
    post_no: 12,
    unread: 1,
    devices: [{ endpoint: FCM, p256dh: 'k', auth: 'a' }],
    ...extra,
  }
}

function database(claims: Claim[]) {
  const calls: [string, Record<string, unknown> | undefined][] = []
  return {
    calls,
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      calls.push([fn, args])
      return { data: fn === 'claim_pushes' ? claims : null, error: null }
    },
  }
}

describe('what an alert says', () => {
  const at = { room: 'poker', postNo: 11, unread: 1 }

  it('who replied, and where', () => {
    expect(alertFor({ ...at, authors: ['wallqa'], onYourReply: false })).toEqual({
      title: 'thewall',
      body: 'wallqa replied in poker/11',
      tag: 'thewall:poker/11',
      url: '/poker/11',
    })
  })

  it('two names fit, and more become a count, newest named', () => {
    expect(alertFor({ ...at, authors: ['wallqa', 'tuck'] }).body).toBe('wallqa and tuck replied in poker/11')
    expect(alertFor({ ...at, authors: ['wallqa', 'tuck', 'ren'] }).body).toBe('wallqa and 2 others replied in poker/11')
  })

  it('says when it was your reply that was answered', () => {
    expect(alertFor({ ...at, authors: ['wallqa'], onYourReply: true }).body).toBe(
      'wallqa answered your reply in poker/11',
    )
  })

  it('works on a wall', () => {
    const alert = alertFor({ room: '~ryan', postNo: 3, unread: 1, authors: ['tuck'] })
    expect(alert.body).toBe('tuck replied in ~ryan/3')
    expect(alert.url).toBe('/~ryan/3')
  })

  it('says only that something is waiting, before the database can say who', () => {
    expect(alertFor(at).body).toBe('one reply is waiting')
    expect(alertFor({ ...at, unread: 4, authors: null }).body).toBe('4 replies are waiting')
  })

  it('never carries what was said', async () => {
    let payload = ''
    const send: Transport = async (_d, body) => ((payload = body), 201)
    await sendDue(database([claim({ authors: ['wallqa'], on_your_reply: false })]), KEYS, send)
    const alert = JSON.parse(payload)
    expect(Object.keys(alert).sort()).toEqual(['body', 'tag', 'title', 'url'])
    expect(alert.body).toBe('wallqa replied in music/12')
  })
})

describe('where it may send', () => {
  it('only to the push services browsers use', () => {
    for (const ok of [FCM, APPLE, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) {
      expect(isPushService(ok), ok).toBe(true)
    }
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://example.com/fcm.googleapis.com/', 'https://169.254.169.254/']) {
      expect(isPushService(bad), bad).toBe(false)
    }
  })

  it('by the same pattern the database checks', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261110010000_push.sql'), 'utf8')
    const pattern = /p_endpoint ~ '([^']+)'/.exec(sql)?.[1]
    expect(pattern, 'the database pattern moved').toBeDefined()
    expect(PUSH_SERVICE.source.replace(/\\\//g, '/')).toBe(pattern)
  })

  it('drops a stored device that is not one, without sending', async () => {
    const send = vi.fn<Transport>(async () => 201)
    const db = database([claim({ devices: [{ endpoint: 'https://example.com/x', p256dh: 'k', auth: 'a' }] })])
    const outcome = await sendDue(db, KEYS, send)
    expect(send).not.toHaveBeenCalled()
    expect(outcome.dropped).toBe(1)
    expect(db.calls).toContainEqual(['drop_push_endpoint', { p_endpoint: 'https://example.com/x' }])
  })
})

describe('what it does with each answer', () => {
  it('sends to every device a person has', async () => {
    const send = vi.fn<Transport>(async () => 201)
    const db = database([claim({ devices: [{ endpoint: FCM, p256dh: 'k', auth: 'a' }, { endpoint: APPLE, p256dh: 'k', auth: 'a' }] })])
    expect(await sendDue(db, KEYS, send)).toEqual({ claimed: 1, sent: 2, dropped: 0, failed: 0 })
    expect(send.mock.calls[0][3]).toBe('t42')
  })

  it('forgets a device the service says is gone', async () => {
    const db = database([claim()])
    const outcome = await sendDue(db, KEYS, async () => 410)
    expect(outcome.dropped).toBe(1)
    expect(db.calls).toContainEqual(['drop_push_endpoint', { p_endpoint: FCM }])
  })

  it('stops for the rest of the run when told to slow down', async () => {
    const devices = Array.from({ length: 25 }, (_, i) => ({ endpoint: `${FCM}${i}`, p256dh: 'k', auth: 'a' }))
    const send = vi.fn<Transport>(async () => 429)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sendDue(database([claim({ devices })]), KEYS, send)
    // The first batch of ten was already in flight; nothing after it.
    expect(send).toHaveBeenCalledTimes(10)
  })

  it('keeps a device when the failure was ours', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = database([claim()])
    const outcome = await sendDue(db, KEYS, async () => 403)
    expect(outcome.failed).toBe(1)
    expect(db.calls.map(([fn]) => fn)).not.toContain('drop_push_endpoint')
  })
})

describe('switched off', () => {
  it('without the private key', () => {
    expect(pushKeys('pub', undefined)).toBeNull()
    expect(pushKeys('pub', '  ')).toBeNull()
    expect(pushKeys(undefined, 'priv')).toBeNull()
  })

  it('names who to contact when no subject is set', () => {
    expect(pushKeys('pub', 'priv')?.subject).toMatch(/^mailto:/)
  })
})
