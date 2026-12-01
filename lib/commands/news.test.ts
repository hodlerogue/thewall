import { describe, expect, it, vi } from 'vitest'
import { createRunner } from '@/lib/commands/run'
import { newsUnsubscribeUrl, unsubscribeUrl } from '@/lib/auth/digest'
import { fixtureEnv, type Env } from '@/lib/shell/env'
import { Session, type SignupApi, type Writer } from '@/lib/shell/session'
import type { Line, Location } from '@/lib/shell/types'

/*
 * The occasional update from the team. Opt-in: only a typed yes — when signup
 * asks once, or `news on` — records consent, with when and how. Anything else
 * leaves it off, and an account that never answered is off.
 */

const text = (lines: Line[]) => lines.map((l) => l.text).join('\n')
const MUSIC: Location = { room: 'music' }
const QUESTION = 'want the occasional update from the team? yes or no.'

function harness(options: { name?: string | null; state?: boolean | null; postFails?: boolean } = {}) {
  let state = options.state === undefined ? false : options.state
  const setNews = vi.fn(async (on: boolean, _via: 'signup' | 'news on') => {
    if (state === null) return { ok: false as const, reason: 'updates from the team aren’t switched on here yet.' }
    state = on
    return { ok: true as const }
  })
  const env: Env = { ...fixtureEnv(), newsState: async () => state, setNews }
  const signup = {
    checkName: async () => ({ available: true, alternates: [] }),
    create: async (name: string) => ({ ok: true as const, name }),
  } as unknown as SignupApi
  const writer: Writer = {
    post: async () => {
      if (options.postFails) throw new Error('the network went away')
      return 7
    },
    reply: async () => 1,
    rename: async (n) => ({ ok: true as const, name: n }),
  }
  const session = new Session(signup, writer, options.name === undefined ? null : options.name)
  return { run: createRunner(env, ['commons'], session), setNews, state: () => state }
}

/** Says something as a guest, then answers the two signup questions. */
async function signUp(run: ReturnType<typeof harness>['run'], address = 'ryan@mail.thewall.social') {
  await run('say hello all', MUSIC)
  await run('ryan', MUSIC)
  return run(address, MUSIC)
}

describe('signup asks once, at the end', () => {
  it('after the account exists and the held sentence is posted, as the last thing', async () => {
    const { run, setNews } = harness()
    const out = text((await signUp(run)).lines)
    expect(out).toContain('and here it is:')
    expect(out.indexOf('and here it is:')).toBeLessThan(out.indexOf(QUESTION))
    expect(out.split('\n').at(-1)).toBe('only if you say yes. anything else you type just carries on.')
    expect(setNews).not.toHaveBeenCalled()
  })

  it('records yes, from signup', async () => {
    const { run, setNews, state } = harness()
    await signUp(run)
    expect(text((await run('yes', MUSIC)).lines)).toContain('yes, then.')
    expect(setNews).toHaveBeenCalledWith(true, 'signup')
    expect(state()).toBe(true)
  })

  it('takes y as yes too', async () => {
    const { run, setNews } = harness()
    await signUp(run)
    await run('y', MUSIC)
    expect(setNews).toHaveBeenCalledWith(true, 'signup')
  })

  it('records nothing for no', async () => {
    const { run, setNews, state } = harness()
    await signUp(run)
    expect(text((await run('no', MUSIC)).lines)).toContain('no updates, then. news on, if you change your mind.')
    expect(setNews).not.toHaveBeenCalled()
    expect(state()).toBe(false)
  })

  it('records nothing for anything else, which runs as itself', async () => {
    const { run, setNews, state } = harness()
    await signUp(run)
    expect(text((await run('look', MUSIC)).lines)).toContain('music is for')
    // And the question is gone: yes is just a word now.
    expect(text((await run('yes', MUSIC)).lines)).toMatch(/i don’t know "yes"/)
    expect(setNews).not.toHaveBeenCalled()
    expect(state()).toBe(false)
  })

  it('is not answered by an address that has yes or no in it', async () => {
    const { run, setNews } = harness()
    const out = text((await signUp(run, 'yes.no@mail.thewall.social')).lines)
    expect(out).toContain(QUESTION)
    expect(setNews).not.toHaveBeenCalled()
  })

  it('records nothing when the sentence handed back is sent with Enter', async () => {
    const { run, setNews, state } = harness({ postFails: true })
    const joined = await signUp(run)
    expect(joined.retry).toMatch(/^say hello all/)
    await run(joined.retry!, MUSIC)
    expect(setNews).not.toHaveBeenCalled()
    expect(state()).toBe(false)
  })

  it('leaves no at the address question meaning "change the name", as it always did', async () => {
    const { run, setNews } = harness()
    await run('say hello all', MUSIC)
    await run('ryan', MUSIC)
    expect(text((await run('no', MUSIC)).lines)).toContain('what do you want to be called?')
    expect(setNews).not.toHaveBeenCalled()
  })

  it('is not asked where the database cannot record it yet', async () => {
    const { run } = harness({ state: null })
    expect(text((await signUp(run)).lines)).not.toContain(QUESTION)
  })
})

describe('news', () => {
  it('is off for an account that never answered', async () => {
    const { run } = harness({ name: 'ryan' })
    expect(text((await run('news', MUSIC)).lines)).toBe('off. news on if you want the occasional update from the team.')
  })

  it('news on records yes, from news on', async () => {
    const { run, setNews } = harness({ name: 'ryan' })
    expect(text((await run('news on', MUSIC)).lines)).toContain('yes, then.')
    expect(setNews).toHaveBeenCalledWith(true, 'news on')
    expect(text((await run('news', MUSIC)).lines)).toContain('on — the occasional update from the team.')
  })

  it('news off turns it off', async () => {
    const { run, state } = harness({ name: 'ryan', state: true })
    expect(text((await run('news off', MUSIC)).lines)).toBe('off. no updates from the team.')
    expect(state()).toBe(false)
  })

  it('says when it is not switched on here', async () => {
    const { run } = harness({ name: 'ryan', state: null })
    expect(text((await run('news', MUSIC)).lines)).toContain('aren’t switched on here yet')
    expect(text((await run('news on', MUSIC)).lines)).toContain('aren’t switched on here yet')
  })

  it('refuses anything else, and a guest', async () => {
    expect(text((await harness({ name: 'ryan' }).run('news maybe', MUSIC)).lines)).toBe('news on, or news off. not "maybe".')
    expect(text((await harness().run('news on', MUSIC)).lines)).toMatch(/reading as a guest/)
  })

  it('is in help, beside notify, and is not part of it', async () => {
    const { run } = harness({ name: 'ryan' })
    const help = text((await run('help', MUSIC)).lines)
    expect(help).toContain('news — updates from the team, if you want them')
    expect(help.indexOf('notify —')).toBeLessThan(help.indexOf('news —'))
    expect(text((await run('help all', MUSIC)).lines)).toContain('news on — the occasional update from the team')
  })
})

describe('the link in an update', () => {
  it('is the digest’s page, with its own list, so it only ever stops updates', () => {
    expect(newsUnsubscribeUrl('https://thewall.social', 'abc')).toBe('https://thewall.social/unsubscribe?t=abc&list=news')
    expect(unsubscribeUrl('https://thewall.social', 'abc')).not.toContain('list=')
  })
})
