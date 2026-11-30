import { describe, expect, it } from 'vitest'
import { createRunner } from '@/lib/commands/run'
import { suggestAlternates, validateName } from '@/lib/auth/names'
import { fixtureEnv, type Env } from '@/lib/shell/env'
import { Session, type SignupApi, type Writer } from '@/lib/shell/session'
import type { Line, Location } from '@/lib/shell/types'

const text = (lines: Line[]) => lines.map((l) => l.text).join('\n')

function harness(
  options: {
    taken?: string[]
    failCreate?: string
    note?: string
    recycled?: Date
    me?: string
    /** What presence answers, for the states the fixture cannot reach. */
    present?: { names: string[]; guests: number }
  } = {},
) {
  const taken = new Set(options.taken ?? ['jameson'])
  const posted: { room: string; body: string }[] = []
  const renamed: string[] = []
  let resends = 0
  const replied: { room: string; postNo: number; body: string; toReply?: number }[] = []

  const api: SignupApi = {
    async checkName(name) {
      const available = !taken.has(name)
      return { available, alternates: available ? [] : suggestAlternates(name, taken) }
    },
    async create(name) {
      if (options.failCreate) return { ok: false as const, reason: options.failCreate }
      // A note means something other than a normal send happened — the demo
      // build sets one, and so does a send that failed.
      return { ok: true as const, name, ...(options.note ? { note: options.note } : {}) }
    },
    async logout() {
      return { ok: true as const }
    },
    async login(name: string) {
      return { ok: true as const, name, note: 'sent' }
    },
    async loginCode(name: string) {
      return { ok: true as const, name }
    },
    async resend() {
      resends += 1
      return { note: 'another key is on its way.' }
    },
  }

  const writer: Writer = {
    async post(room, body) {
      posted.push({ room, body })
      return 42
    },
    async reply(room, postNo, body, toReply) {
      replied.push({ room, postNo, body, toReply })
      // Per post, like the real allocator — a single counter would teach these
      // tests a numbering rule the site does not have.
      return replied.filter((r) => r.room === room && r.postNo === postNo).length
    },
    async rename(name) {
      if (taken.has(name)) return { ok: false as const, reason: `${name} is taken` }
      renamed.push(name)
      return { ok: true as const, name, recycled: options.recycled }
    },
  }

  // `me` skips the signup ask, for the assertions that are about what a
  // named person sees rather than about §3.9's flow.
  const session = new Session(api, writer, options.me)
  const base = fixtureEnv()
  // The fixture always has somebody in the room. `live.present()` answers
  // `{ names: [], guests: 0 }` whenever the channel is not open, and that is a
  // state `who` has to read properly rather than one to hope for.
  const env: Env = options.present ? { ...base, who: async () => options.present! } : base
  const run = createRunner(env, ['commons'], session)

  return { session, run, posted, replied, renamed, resendCount: () => resends }
}

describe('§3.9 — signup is deferred to first contribution', () => {
  it('lets you read everything without ever asking who you are', async () => {
    const { run, session } = harness()
    const at: Location = { room: 'music' }

    for (const command of ['look', 'go 12', 'leave', 'who', 'help']) {
      const out = text((await run(command, at)).lines)
      expect(out.toLowerCase(), command).not.toMatch(/what do you want to be called/)
    }
    expect(session.name()).toBeNull()
  })

  it('asks for a name only when you first try to say something', async () => {
    const { run, session } = harness()
    const out = text((await run('say the AC is out again', { room: 'music' })).lines)

    expect(out).toMatch(/what do you want to be called\?/)
    expect(session.isAsking()).toBe(true)
  })

  it('posts the held sentence automatically — you never re-type it', async () => {
    const { run, posted, session } = harness()
    const at: Location = { room: 'music' }
    const sentence = 'found my dad’s records in the garage'

    await run(`say ${sentence}`, at)
    await run('newcomer', at)
    const done = await run('newcomer@example.com', at)

    expect(posted).toEqual([{ room: 'music', body: sentence }])
    /*
     * The sentence itself, not a claim that it went. Signing up puts four or
     * five lines between the words and the confirmation, so "the thing you were
     * trying to say is up" pointed off the top of the screen — reported as
     * having to type `look` to find out what you had said.
     */
    expect(text(done.lines)).toMatch(/and here it is:/)
    expect(text(done.lines)).toContain(sentence)
    /*
     * And what the name does not mean yet. The prompt stops saying `guest` at
     * this moment, which was read as "it looks like you're logged in" — true of
     * the session, and not true of the address, which nobody has proven. Left
     * unsaid, the first anybody heard of it was the gate refusing their second
     * sentence with "check your email to keep saying things".
     */
    expect(text(done.lines)).toMatch(/the address isn’t proven until you follow that key/)
    expect(text(done.lines)).toMatch(/before the next thing you say/)
    // The prompt stops saying `guest` in the same breath.
    expect(done.identity).toBe('newcomer')
    expect(session.name()).toBe('newcomer')
    expect(session.isAsking()).toBe(false)
  })

  it('sends the held reply to the post you were standing in', async () => {
    const { run, replied, posted } = harness()
    const at: Location = { room: 'music', postId: 12 }

    await run('say warped ones still play', at)
    await run('newcomer', at)
    await run('newcomer@example.com', at)

    expect(replied).toEqual([{ room: 'music', postNo: 12, body: 'warped ones still play' }])
    expect(posted).toEqual([])
  })

  it('cancel returns to reading with nothing lost and nothing sent', async () => {
    const { run, posted, session } = harness()
    const at: Location = { room: 'music' }

    await run('say something i thought better of', at)
    const out = text((await run('cancel', at)).lines)

    expect(out).toMatch(/nothing sent/)
    expect(posted).toEqual([])
    expect(session.isAsking()).toBe(false)
    expect(session.name()).toBeNull()

    // And the shell is a shell again.
    expect(text((await run('look', at)).lines)).toMatch(/records|bass player/)
  })

  it('cancels from the email question too', async () => {
    const { run, posted } = harness()
    const at: Location = { room: 'music' }
    await run('say hello', at)
    await run('newcomer', at)
    const out = text((await run('cancel', at)).lines)
    expect(out).toMatch(/nothing sent/)
    expect(posted).toEqual([])
  })

  it('treats answers as answers, not commands', async () => {
    const { run, session } = harness()
    const at: Location = { room: 'music' }
    await run('say hello', at)

    // `read` is an alias for `go`. Mid-signup it has to be a name — after
    // checking that it was meant as one.
    const out = text((await run('read', at)).lines)
    expect(out).not.toMatch(/i don’t know/)
    expect(session.isAsking()).toBe(true)
    expect(out).toMatch(/do you want to be called read\?/)
    // Confirmed, it was accepted as a name and moved on to the second question.
    expect(text((await run('y', at)).lines)).toMatch(/where should i send your key\?/)
  })

  it('checks before taking a command word as a name', async () => {
    const at: Location = { room: 'music' }
    // QA: `logout` typed at the name question became the account `logout`.
    const { run, session, posted } = harness()
    const sentence = 'kept through all of this'
    await run(`say ${sentence}`, at)

    const asked = text((await run('logout', at)).lines)
    expect(asked).toMatch(/“logout” is something you can type, too/)
    expect(asked).toMatch(/cancel stops here/)
    expect(asked).not.toMatch(/where should i send your key/)

    // Anything but y or n asks again, and spends nothing.
    expect(text((await run('maybe', at)).lines)).toMatch(/y or n\.[\s\S]*called logout\?/)

    // n: back to the name question, sentence still held.
    expect(text((await run('n', at)).lines)).toMatch(/what do you want to be called\?/)
    expect(session.isAsking()).toBe(true)
    await run('newcomer', at)
    await run('newcomer@example.com', at)
    expect(session.name()).toBe('newcomer')
    expect(posted).toEqual([{ room: 'music', body: sentence }])
  })

  it('stays at the name question when a confirmed command word is taken', async () => {
    const at: Location = { room: 'music' }
    const { run, session } = harness({ taken: ['look'] })
    await run('say hello', at)
    await run('look', at)
    const out = text((await run('y', at)).lines)
    expect(out).toMatch(/look is taken/)
    expect(session.isAsking()).toBe(true)
    // Still answering the name question, not a bare prompt holding a sentence.
    expect(text((await run('looker', at)).lines)).toMatch(/where should i send your key\?/)
  })

  it('points at login when the name typed is login', async () => {
    const at: Location = { room: 'music' }
    const { run } = harness()
    await run('say hello', at)
    expect(text((await run('login', at)).lines)).toMatch(/already have an account\? type login and its name/)
  })

  it('cancel stops from the check, too', async () => {
    const at: Location = { room: 'music' }
    const { run, session, posted } = harness()
    await run('say hello', at)
    await run('logout', at)
    expect(text((await run('cancel', at)).lines)).toMatch(/nothing sent/)
    expect(session.isAsking()).toBe(false)
    expect(posted).toEqual([])
  })

  it('never asks for a password — a prompt cannot mask input (§9)', async () => {
    const { run } = harness()
    const at: Location = { room: 'music' }
    const first = text((await run('say hello', at)).lines)
    const second = text((await run('newcomer', at)).lines)
    const all = `${first}\n${second}`.toLowerCase()

    // It may mention passwords, but only to say there aren't any.
    expect(all).not.toMatch(/(choose|enter|pick|type|set) a password|password\?/)
    expect(second).toMatch(/no password/)
  })

  it('suggests alternates when the name is taken, rather than just refusing', async () => {
    const { run } = harness({ taken: ['marisol'] })
    const at: Location = { room: 'music' }
    await run('say hello', at)
    const out = text((await run('marisol', at)).lines)

    expect(out).toMatch(/marisol is taken/)
    expect(out).toMatch(/are free/)
  })

  it('explains a malformed name and offers one that works', async () => {
    const { run } = harness()
    const at: Location = { room: 'music' }
    await run('say hello', at)

    const out = text((await run('Mari Sol!', at)).lines)
    expect(out).toMatch(/letters, numbers and underscores only/)
    expect(out).toMatch(/mari_sol would work/)
  })

  it('does not accept something that is not an email', async () => {
    const { run, posted } = harness()
    const at: Location = { room: 'music' }
    await run('say hello', at)
    await run('newcomer', at)

    const out = text((await run('not-an-email', at)).lines)
    expect(out).toMatch(/doesn’t look like an email/)
    expect(posted).toEqual([])
  })

  it('keeps the held sentence when the account cannot be created', async () => {
    const { run, posted } = harness({ failCreate: 'that email is already here.' })
    const at: Location = { room: 'music' }
    await run('say hello', at)
    await run('newcomer', at)

    const out = text((await run('newcomer@example.com', at)).lines)
    expect(out).toMatch(/already here/)
    expect(posted).toEqual([])
  })

  it('goes straight through once you have a name', async () => {
    const { run, posted, session } = harness()
    const at: Location = { room: 'music' }

    await run('say first', at)
    await run('newcomer', at)
    await run('newcomer@example.com', at)
    posted.length = 0

    const out = text((await run('say second', at)).lines)
    expect(out).toMatch(/music\/42/)
    expect(posted).toEqual([{ room: 'music', body: 'second' }])
    expect(session.isAsking()).toBe(false)
  })

  it('tells a guest why they are not named, and what changes it', async () => {
    const { run } = harness()
    const out = text((await run('who', { room: 'music' })).lines)

    /*
     * "say something and you'll be on the list? what list?" — the old wording
     * pointed two lines up at a comma-separated row of names, which is not
     * there at all when nobody is signed in.
     *
     * So: no bare referents. It may not lean on a "list" or a "them" that the
     * output does not always contain, and it has to name what happens next.
     */
    expect(out).not.toMatch(/the list|one of them/)
    expect(out).toMatch(/reading without a name/)
    expect(out).toMatch(/asked what to call you/)
  })

  it('says it whether or not there is anybody else here to point at', async () => {
    // `live.present()` answers `{ names: [], guests: 0 }` whenever the channel
    // is not open, which is the state the old wording could not survive: the
    // line above it read "nobody signed in right now", and the hint claimed to
    // be one of them.
    const { run } = harness({ present: { names: [], guests: 0 } })
    const out = text((await run('who', { room: 'music' })).lines)

    expect(out).toMatch(/nobody signed in right now/)
    expect(out).toMatch(/reading without a name/)
    expect(out).not.toMatch(/one of them/)
  })
})

describe('§4.7 (revised) — the key has to be gettable', () => {
  it('resend asks for another one', async () => {
    const { run, resendCount } = harness()
    const at: Location = { room: 'music' }

    await run('say hello', at)
    await run('newcomer', at)
    await run('newcomer@example.com', at)

    const out = text((await run('resend', at)).lines)
    expect(out).toMatch(/another key/)
    expect(resendCount()).toBe(1)
  })

  it('does not pretend to resend when there is no account yet', async () => {
    const { run, resendCount } = harness()
    const out = text((await run('resend', { room: 'music' })).lines)
    expect(out).toMatch(/nothing to send yet/)
    expect(resendCount()).toBe(0)
  })

  it('is reachable by the words someone would actually reach for', async () => {
    const { parse } = await import('@/lib/commands/parse')
    for (const word of ['resend', 'verify', 'key']) {
      expect(parse(word)?.command?.verb, word).toBe('resend')
    }
  })

  it('stays out of help, like the pipe — the error that needs it names it', async () => {
    const { run } = harness()
    const out = text((await run('help', { room: 'music' })).lines)
    expect(out).not.toMatch(/resend/)
  })
})

describe('§4.1 — mail is the reason to come back', () => {
  it('tells a guest why they have none, rather than showing an empty box', async () => {
    const { run } = harness()
    const out = text((await run('mail', { room: 'music' })).lines)
    expect(out).toMatch(/reading as a guest/)
    expect(out).toMatch(/say something/)
  })

  it('is reachable by the words someone would reach for', async () => {
    const { parse } = await import('@/lib/commands/parse')
    for (const word of ['mail', 'replies', 'inbox', 'unread']) {
      expect(parse(word)?.command?.verb, word).toBe('mail')
    }
  })

  it('is in help — unlike the pipe, there is no reason to hide it', async () => {
    const { run } = harness()
    const out = text((await run('help', { room: 'music' })).lines)
    expect(out).toMatch(/mail — /)
  })

  it('explains that nothing arrives uninvited (§4.1, as revised)', async () => {
    /*
     * This asserted that `what mail` says nothing is "emailed", which was true
     * until email existed. It is now off-by-default rather than absent, so the
     * claim worth pinning is the one that survived: mail itself still waits to
     * be asked, and the thing that does arrive is named as something you switch
     * on. Leaving the old assertion would have meant the documentation was
     * checked for a sentence that had become false.
     */
    const { run } = harness()
    const out = text((await run('what mail', { room: 'music' })).lines)
    expect(out).toMatch(/nothing arrives unless you asked/)
    expect(out).toMatch(/notify on/)
    expect(out).toMatch(/notify push on/)
  })
})

describe('name rules match the schema', () => {
  it('accepts what the profiles_name_shape check accepts', () => {
    for (const name of ['ren', 'marisol', 'dev_2', 'a1']) {
      expect(validateName(name), name).toMatchObject({ ok: true })
    }
  })

  it('rejects what the database would reject', () => {
    for (const name of ['a', '', 'x'.repeat(21), 'has space', 'Ünicode', 'dash-name']) {
      expect(validateName(name).ok, name).toBe(false)
    }
  })

  it('lowercases, because names are case-insensitive in the schema', () => {
    expect(validateName('Marisol')).toMatchObject({ ok: true, name: 'marisol' })
  })

  it('keeps reserved names out of reach', () => {
    for (const name of ['guest', 'admin', 'thewall', 'lobby']) {
      expect(validateName(name).ok, name).toBe(false)
    }
  })

  it('only ever suggests names that would themselves be valid', () => {
    const taken = new Set(['ren', 'ren_', 'ren1'])
    for (const suggestion of suggestAlternates('ren', taken)) {
      expect(validateName(suggestion), suggestion).toMatchObject({ ok: true })
      expect(taken.has(suggestion)).toBe(false)
    }
  })

  it('does not suggest anything longer than the column allows', () => {
    const long = 'x'.repeat(20)
    for (const suggestion of suggestAlternates(long, new Set())) {
      expect(suggestion.length).toBeLessThanOrEqual(20)
    }
  })
})

describe('§4.6 revised — rename, as often as you like', () => {
  const at: Location = { room: 'music' }

  async function named(options: Parameters<typeof harness>[0] = {}) {
    const h = harness(options)
    await h.run('say hello', at)
    await h.run('newcomer', at)
    await h.run('newcomer@example.com', at)
    return h
  }

  it('changes what the prompt calls you', async () => {
    const { run, session, renamed } = await named()
    const out = await run('rename betterchoice', at)

    expect(renamed).toEqual(['betterchoice'])
    expect(session.name()).toBe('betterchoice')
    expect(out.identity).toBe('betterchoice')
    expect(text(out.lines)).toMatch(/you’re betterchoice now/)
  })

  it('says out loud what renaming costs', async () => {
    // Both consequences of the two decisions taken here, stated at the moment
    // they become true rather than discovered afterwards: attribution follows
    // the new name, and the old one is immediately anybody's.
    const { run } = await named()
    const out = text((await run('rename betterchoice', at)).lines)
    expect(out).toMatch(/everything you’ve said says betterchoice/)
    expect(out).toMatch(/newcomer is free for anyone to take/)
  })

  it('says when the name has been worn before', async () => {
    const { run } = await named({ recycled: new Date(Date.now() - 3 * 60 * 60_000) })
    const out = text((await run('rename secondhand', at)).lines)
    expect(out).toMatch(/was somebody else’s until 3h ago/)
  })

  it('refuses a taken name without changing anything', async () => {
    const { run, session, renamed } = await named({ taken: ['jameson'] })
    const out = text((await run('rename jameson', at)).lines)

    expect(out).toMatch(/jameson is taken/)
    expect(renamed).toEqual([])
    expect(session.name()).toBe('newcomer')
  })

  it('explains a malformed name the way signup does', async () => {
    const { run, renamed } = await named()
    const out = text((await run('rename Mari Sol!', at)).lines)
    expect(out).toMatch(/letters, numbers and underscores only/)
    expect(renamed).toEqual([])
  })

  it('does not let you take a reserved name by renaming into it', async () => {
    // The signup path checks this; renaming is a second door onto the same
    // room, and `admin` walking in through it would be just as bad.
    const { run, renamed } = await named()
    expect(text((await run('rename admin', at)).lines)).toMatch(/spoken for/)
    expect(renamed).toEqual([])
  })

  it('shrugs at renaming to what you already are', async () => {
    const { run, renamed } = await named()
    expect(text((await run('rename newcomer', at)).lines)).toMatch(/already newcomer/)
    expect(renamed).toEqual([])
  })

  it('tells a guest how to get a name rather than how to change one', async () => {
    const { run, session } = harness()
    const out = text((await run('rename anything', at)).lines)
    expect(out).toMatch(/don’t have a name yet/)
    expect(session.name()).toBeNull()
  })

  it('asks what to rename to, and suggests something, when given nothing', async () => {
    const { run } = await named()
    const out = text((await run('rename', at)).lines)
    expect(out).toMatch(/rename to what/)
    expect(out).toMatch(/newcomer_/)
  })

  it('is a command, not an answer, mid-signup', async () => {
    // Everything typed while a question is open is an answer (§3.9), so this
    // must become a name rather than silently renaming a guest.
    const { run, session } = harness()
    await run('say hello', at)
    await run('rename', at)
    expect(session.isAsking()).toBe(true)
    expect(session.name()).toBeNull()
  })
})

describe('§3.9 — one step back, when the name was wrong', () => {
  const at: Location = { room: 'music' }

  it('says the name back, so a typo is visible before the next question', async () => {
    const { run } = harness()
    await run('say something worth keeping', at)
    const out = text((await run('newcomr', at)).lines)

    // The only confirmation used to be the question changing.
    expect(out).toMatch(/newcomr, then/)
    expect(out).toMatch(/type back/)
  })

  it('goes back to the name question with the sentence still held', async () => {
    const { run, posted, session } = harness()
    const sentence = 'the thing i would hate to retype'

    await run(`say ${sentence}`, at)
    await run('newcomr', at)
    const back = text((await run('back', at)).lines)

    expect(back).toMatch(/nothing was made/)
    expect(back).toMatch(/newcomr is still free/)
    expect(back).toMatch(/what do you want to be called\?/)
    expect(session.isAsking()).toBe(true)

    // And the whole flow still completes, with the sentence nobody retyped.
    await run('newcomer', at)
    await run('newcomer@example.com', at)
    expect(session.name()).toBe('newcomer')
    expect(posted).toEqual([{ room: 'music', body: sentence }])
  })

  it('does not create anything under the name it went back from', async () => {
    const { run, session } = harness()
    await run('say hello', at)
    await run('wrongname', at)
    await run('back', at)
    await run('rightname', at)
    await run('rightname@example.com', at)

    expect(session.name()).toBe('rightname')
  })

  it('accepts the words somebody actually types when they realize', async () => {
    for (const word of ['back', 'oops', 'wait', 'rename', 'no']) {
      const { run, session } = harness()
      await run('say hello', at)
      await run('newcomr', at)
      const out = text((await run(word, at)).lines)
      expect(out, word).toMatch(/what do you want to be called\?/)
      expect(session.name(), word).toBeNull()
    }
  })

  it('leaves those words usable as names, where they are names', async () => {
    // The name question must not intercept them. Doing so is the bug that made
    // accounts called `look`, and `back` is a name somebody may well want.
    const { run, session } = harness()
    await run('say hello', at)
    await run('back', at)
    // `back` is also an alias for `leave`, so it is checked first.
    await run('y', at)
    await run('back@example.com', at)
    expect(session.name()).toBe('back')
  })

  it('names the way out when the email does not parse', async () => {
    const { run } = harness()
    await run('say hello', at)
    await run('newcomr', at)
    const out = text((await run('not-an-email', at)).lines)
    expect(out).toMatch(/doesn’t look like an email/)
    expect(out).toMatch(/type back/)
  })
})


describe('agreeing to the terms, at the one moment there is', () => {
  it('says what sending the address does, before it is sent', async () => {
    const { run } = harness()
    await run('say something', { room: 'music' })
    const out = text((await run('newcomer', { room: 'music' })).lines)

    expect(out).toContain('means you agree to the terms')
    expect(out).toContain('type terms')
  })

  it('lets you read either document without losing your place', async () => {
    /*
     * The email question already said `type privacy for what's kept`, and that
     * instruction did not work: mid-signup everything typed is an answer, so it
     * came back as "that doesn't look like an email address". An instruction the
     * product refuses is worse than none, and the terms line made it two.
     */
    const { run } = harness()
    await run('say something', { room: 'music' })
    await run('newcomer', { room: 'music' })

    for (const document of ['terms', 'privacy']) {
      const out = text((await run(document, { room: 'music' })).lines)
      expect(out, document).not.toContain('doesn’t look like an email address')
      // And the question is asked again, since a document is long enough to
      // have pushed it off the screen.
      expect(out, document).toContain('where should i send your key?')
    }
  })

  it('still takes the address afterwards, with the sentence still held', async () => {
    const { run, posted } = harness()
    await run('say a thing worth keeping', { room: 'music' })
    await run('newcomer', { room: 'music' })
    await run('terms', { room: 'music' })

    const done = await run('newcomer@example.com', { room: 'music' })
    expect(done.identity).toBe('newcomer')
    expect(posted).toEqual([{ room: 'music', body: 'a thing worth keeping' }])
  })

  it('does not spend a name on a document at the name question', () => {
    // `terms` is a perfectly good name, and intercepting it where names are
    // taken is the bug that once made people's accounts `look`.
    expect(validateName('terms')).toMatchObject({ ok: true })
    expect(validateName('privacy')).toMatchObject({ ok: true })
  })
})


describe('what a post number is for, and where there isn’t one', () => {
  /*
   * A screenshot of commons, with the question that came with it: "i'm not
   * seeing any numbers next to these posts. don't i need to type a number to
   * open it so i can reply? but it tells me the post number when i'm the one
   * sending it."
   *
   * Both halves were right. Commons shows no numbers because §3.10 gives it
   * none to show — and the confirmation announced one anyway.
   */
  it('does not announce a number in commons, where a number means nothing', async () => {
    const { run } = harness({ me: 'ryan' })
    const out = text((await run('say good to be here', { room: 'commons' })).lines)

    /*
     * A word, and only here — commons is the one place with no address to give
     * instead. It went to nothing at all for a while, on the rule that success
     * prints a value or prints nothing; from real use, "instead of just LOOKING
     * like it's sent" is what nothing reads as, and commons is where that bites
     * hardest because your own words never arrive back down the live channel
     * either.
     *
     * Still no number: `go 26` in commons answers "there's nothing to open
     * here", so naming 26 would point at a door that is not there.
     */
    expect(out).toBe('said.')
    expect(out).not.toMatch(/\d/)
  })

  it('prints the post as a header, in the room’s own grammar', async () => {
    /*
     * `address  author, when` — the same shape a room prints over every post,
     * and the reason it is not just the address: your post used to have two
     * appearances, a filing reference when you wrote it and a post when you
     * read it back. "If you press look and the page reloads, now your message
     * shows in the same way other people's message shows."
     *
     * Still no status word. `said.` was a delivery receipt and success does not
     * need one; a header is not a receipt, it is the thing itself.
     */
    const { run } = harness({ me: 'ryan' })
    const lines = (await run('say found my dad’s records', { room: 'music' })).lines

    expect(lines[0].text).toBe('music/42  ryan, just now')
    expect(text(lines)).not.toMatch(/said/)
  })

  it('heads it with the whole address, not a bare number', async () => {
    // A lone `42` under a sentence is cryptic, and `go 42` only works while you
    // are standing in the room it belongs to. What is printed is what `go`
    // takes from anywhere, which is what every other listing prints too.
    const { run } = harness({ me: 'ryan' })
    const lines = (await run('say hello', { room: 'music' })).lines
    expect(lines[0].text.startsWith('music/42')).toBe(true)
    expect(lines[0].text.startsWith('42')).toBe(false)
  })

  it('heads it dim, because the bright thing is now the sentence above it', async () => {
    /*
     * This was accent, deliberately, and reverting it needs the reason.
     *
     * It was accent because it was the only bright thing on screen after a
     * contribution: the echo above it — including the sentence itself — was all
     * dimmed, so the one line saying "that happened" had to carry the weight.
     * `echoOf` moved that weight where it belongs. A header is a header, and
     * every room on this site prints headers dim.
     */
    const { run } = harness({ me: 'ryan' })
    const lines = (await run('say hello', { room: 'music' })).lines
    expect(lines[0].tone).toBe('dim')
  })

  it('explains what the number is for once, and then stops', async () => {
    /*
     * "When I send a message it says 'go 5 to see the replies' under it, and
     * it's happening each time — that's cluttering things."
     *
     * Both halves of that are right, and they were both caused by one line
     * doing two jobs. The number is information and belongs on every post; the
     * sentence explaining what a number is for is teaching, and teaching that
     * repeats is nagging. It was two lines of furniture under everything
     * anybody wrote.
     */
    const { run } = harness({ me: 'ryan' })
    const first = text((await run('say found my dad’s records', { room: 'music' })).lines)
    const second = text((await run('say and a working turntable', { room: 'music' })).lines)
    const third = text((await run('say two of them actually', { room: 'music' })).lines)

    expect(first).toMatch(/that’s where it lives/)
    expect(second).not.toMatch(/opens it/)
    expect(third).not.toMatch(/opens it/)

    // The address itself is not the part that was clutter. It stays.
    expect(second).toMatch(/music\/\d+/)
    expect(third).toMatch(/music\/\d+/)
  })

  it('counts a wall post as having explained it too', async () => {
    // Two branches print the line — a room and a wall — and suppressing only
    // the one you tested leaves the other saying it forever.
    const { run } = harness({ me: 'ryan' })
    const first = text((await run('say hello', { room: '~ryan' })).lines)
    // Or this passes because the wall post failed and printed nothing at all.
    expect(first).toMatch(/~ryan\/\d+ opens it/)

    const second = text((await run('say again', { room: 'music' })).lines)
    expect(second).not.toMatch(/opens it/)
  })

  it('holds that fact with the sentence, across the two signup questions', async () => {
    /*
     * The path the e2e suite caught and this one had missed: the first thing
     * anybody writes is posted by the signup flow, not by `say`, and usually in
     * commons. Working it out at landing time is too late — by then the only
     * thing that knew has been two questions ago.
     */
    const { run } = harness()
    await run('say good to be here', { room: 'commons' })
    await run('ryan', { room: 'commons' })
    const out = text((await run('ryan@example.com', { room: 'commons' })).lines)

    /*
     * Commons has no address to print, which used to leave the word `said.` as
     * the entire result — a receipt, under a signup exchange, for something the
     * person could no longer see. The words come back instead, headed the way
     * commons heads everything: who, and when.
     */
    expect(out).toMatch(/and here it is:/)
    expect(out).toContain('good to be here')
    expect(out).toMatch(/ryan, just now/)
    expect(out).not.toMatch(/commons\/\d+/)
    expect(out).not.toMatch(/said\./)
  })

  it('still gives the address when the held sentence lands in a keeping room', async () => {
    const { run } = harness()
    await run('say found my dad’s records', { room: 'music' })
    await run('ryan', { room: 'music' })
    const out = text((await run('ryan@example.com', { room: 'music' })).lines)

    expect(out).toMatch(/music\/\d+/)
    expect(out).toMatch(/that’s where it lives/)
  })

  it('answers a reply with the reply’s own number', async () => {
    /*
     * This printed the *post's* address — `music/12` — because §4.3 gave a
     * reply no address of its own, so the post was the only true thing to give
     * back. A reply has a number now, and that changes which fact is worth a
     * line: `music/12` is already on the screen, in the prompt directly below.
     * The number is not, and it is what somebody else needs in order to answer
     * you.
     *
     * Still one line, still no status word — the same shape a new post gets.
     */
    const { run } = harness({ me: 'ryan' })
    const out = text((await run('say i agree', { room: 'music', postId: 12 })).lines)
    expect(out).toMatch(/^\d+ {2}ryan, just now$/)
  })
})

describe('help does not offer what commons cannot do', () => {
  it('lists reply in commons now that naming a post makes it work there', async () => {
    /*
     * This asserted the opposite, and the reasoning was right at the time:
     * `reply` could never work in commons — §3.10 gives it no threads and a
     * trigger in the schema refuses replies there — and a verb listed where it
     * always fails is the same defect as a palette chip that always fails.
     *
     * What changed is the verb. `reply music/12 <something>` names where it is
     * going, so it works from wherever you are standing, commons included.
     * Keeping it off the list would have meant the site answering that line
     * with "commons doesn't keep replies" — a true sentence about a different
     * question, which is the §3.7 failure this pair of tests exists to catch.
     */
    const { run } = harness()
    expect(text((await run('help', { room: 'commons' })).lines)).toMatch(/^reply — /m)
    expect(text((await run('help', { room: 'music' })).lines)).toMatch(/^reply — /m)
  })

  it('says what commons cannot do when somebody replies to nothing there', async () => {
    const { run } = harness()
    const out = text((await run('reply nice one', { room: 'commons' })).lines)
    expect(out).toContain('commons keeps nothing')
    // And names the thing that does work from here, rather than stopping at
    // the refusal (§3.7).
    expect(out).toMatch(/reply \S+\/\d+/)
  })

  it('answers a post in a room from commons, which is why it is listed', async () => {
    const { run, replied } = harness({ me: 'ryan' })
    await run('reply music/12 that was the good one', { room: 'commons' })
    expect(replied).toContainEqual(
      expect.objectContaining({ room: 'music', postNo: 12, body: 'that was the good one' }),
    )
  })

  it('does not offer to open a post in a room that has none', async () => {
    const { run } = harness()
    const out = text((await run('help', { room: 'commons' })).lines)

    expect(out).toMatch(/^go — go to another room$/m)
    expect(out).not.toMatch(/^go — open a post$/m)
  })
})

/**
 * Where no key was sent, nothing may say to follow one.
 *
 * Found by walking the demo. The demo's note is "nothing was sent — this is a
 * demo, and your address wasn't kept", and directly under it sat "the address
 * isn't proven until you follow that key" — pointing at a key the line above
 * had just said did not exist — followed by "i'll ask for it before the next
 * thing you say", which the demo then did not do, because there is nothing
 * there to verify against. Both lines were mine.
 */
describe('signup, where the key could not be sent', () => {
  it('says the name is yours and stops there', async () => {
    const { run } = harness({ note: 'nothing was sent — this is a demo, and your address wasn’t kept.' })
    await run('say hello', { room: 'music' } as Location)
    await run('marko', { room: 'music' } as Location)
    const done = await run('marko@example.com', { room: 'music' } as Location)

    expect(text(done.lines)).toContain('nothing was sent')
    expect(text(done.lines)).toContain('you’re marko here now.')
  })

  it('does not point at a key that was never sent', async () => {
    const { run } = harness({ note: 'nothing was sent — this is a demo, and your address wasn’t kept.' })
    await run('say hello', { room: 'music' } as Location)
    await run('marko', { room: 'music' } as Location)
    const done = await run('marko@example.com', { room: 'music' } as Location)

    expect(text(done.lines)).not.toContain('follow that key')
  })

  it('does not promise an ask that will not come', async () => {
    const { run } = harness({ note: 'nothing was sent — this is a demo, and your address wasn’t kept.' })
    await run('say hello', { room: 'music' } as Location)
    await run('marko', { room: 'music' } as Location)
    const done = await run('marko@example.com', { room: 'music' } as Location)

    expect(text(done.lines)).not.toContain('before the next thing you say')
  })

  it('still says both where a key really went out', async () => {
    const { run } = harness()
    await run('say hello', { room: 'music' } as Location)
    await run('marko', { room: 'music' } as Location)
    const done = await run('marko@example.com', { room: 'music' } as Location)

    expect(text(done.lines)).toContain('follow that key')
    expect(text(done.lines)).toContain('before the next thing you say')
  })
})
