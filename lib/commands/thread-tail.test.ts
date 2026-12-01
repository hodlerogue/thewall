import { describe, expect, it } from 'vitest'
import { createRunner } from '@/lib/commands/run'
import { fixtureWriter } from '@/lib/shell/demo'
import { fixtureEnv, type Env, type MailItem } from '@/lib/shell/env'
import type { Room } from '@/lib/shell/model'
import { Session, type SignupApi } from '@/lib/shell/session'
import type { Line, Location } from '@/lib/shell/types'

/*
 * Reported from an iPhone in poker/11: `mail` showed wallqa's reply with no post
 * and no other replies around it, `reply good one` answered with a lone
 * "3 ryan, just now", and `look` was the first time the thread was on screen.
 * With a keyboard up a phone shows about eight lines; the thread was in the
 * scrollback, out of sight. So both now end in the thread's tail.
 */

const text = (lines: Line[]) => lines.map((l) => l.text).join('\n')
const THREAD: Location = { room: 'poker', postId: 11 }
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

function world(replies = 2): Room[] {
  return [
    {
      slug: 'poker',
      gloss: 'cards',
      ephemeral: false,
      posts: [
        {
          id: 11,
          author: 'ryan',
          body: 'who is around for a game tonight?\nusual stakes.',
          createdAt: ago(600),
          replies: Array.from({ length: replies }, (_, i) => ({
            id: i + 1,
            author: i === replies - 1 ? 'wallqa' : 'tuck',
            body: i === replies - 1 ? 'push test reply, please ignore' : `reply number ${i + 1}`,
            createdAt: ago(60 - i),
          })),
        },
      ],
    },
    {
      slug: 'music',
      gloss: 'songs',
      ephemeral: false,
      posts: [
        {
          id: 12,
          author: 'ryan',
          body: 'found my dad’s records',
          createdAt: ago(900),
          replies: [{ id: 1, author: 'marisol', body: 'warped ones still play', createdAt: ago(300) }],
        },
      ],
    },
  ]
}

function harness(rooms = world(), mail: (rooms: Room[]) => MailItem[] = () => []) {
  let session: Session
  const env: Env = { ...fixtureEnv(rooms), readMail: async () => mail(rooms) }
  session = new Session({} as SignupApi, fixtureWriter(rooms, () => session.name()), 'ryan')
  return { run: createRunner(env, ['commons'], session), env }
}

/** Everything unread in a thread, as `mail()` would return it, newest first. */
const unreadIn = (room: string, postId: number, from: number) => (rooms: Room[]): MailItem[] =>
  rooms
    .find((r) => r.slug === room)!
    .posts.find((p) => p.id === postId)!
    .replies.filter((reply) => reply.id >= from)
    .map((reply) => ({ room, postId, author: reply.author, body: reply.body, createdAt: reply.createdAt }))
    .reverse()

describe('after an answer lands', () => {
  it('shows the thread, ending at yours', async () => {
    const { run } = harness()
    const out = text((await run('reply good one', THREAD)).lines)
    expect(out).toContain('who is around for a game tonight?')
    expect(out).toContain('push test reply, please ignore')
    expect(out.split('\n').at(-1)).toMatch(/^3 {2}ryan, just now$/)
    // Your words are on the echo line above, so they are not printed again.
    expect(out).not.toContain('good one')
    // And the prompt already names where you are.
    expect(out).not.toContain('poker/11')
  })

  it('says which reply yours answers', async () => {
    const { run } = harness()
    const out = text((await run('reply 2 ha', THREAD)).lines)
    expect(out.split('\n').at(-1)).toMatch(/^3 {2}ryan, just now {2}→ 2$/)
  })

  it('does the same for say inside a post', async () => {
    const { run } = harness()
    const out = text((await run('say good one', THREAD)).lines)
    expect(out).toContain('who is around for a game tonight?')
    expect(out.split('\n').at(-1)).toMatch(/^3 {2}ryan, just now$/)
  })

  it('shows only the end of a long thread, and says where the rest is', async () => {
    const { run } = harness(world(9))
    const out = text((await run('reply good one', THREAD)).lines)
    expect(out).toContain('6 earlier replies — look for the rest.')
    expect(out).not.toContain('reply number 6')
    expect(out).toContain('reply number 7')
  })

  it('names the thread when you answered it from somewhere else', async () => {
    const { run } = harness(world(9))
    const out = text((await run('reply poker/11 good one', {})).lines)
    expect(out.split('\n')[0]).toMatch(/^poker\/11 {2}ryan,/)
    expect(out).toContain('go poker/11 for the rest.')
  })

  it('opens the post on its first line, cut short when it runs on', async () => {
    const rooms = world()
    rooms[0].posts[0].body = 'x'.repeat(300)
    const out = text((await harness(rooms).run('reply ok', THREAD)).lines)
    expect(out).toContain(`${'x'.repeat(99)}…`)
    expect(out).not.toContain('x'.repeat(101))
  })
})

describe('mail', () => {
  it('shows the newest thread as a thread, with what is unread marked', async () => {
    const { run } = harness(world(), unreadIn('poker', 11, 2))
    const result = await run('mail', THREAD)
    const out = text(result.lines)
    expect(out).toContain('who is around for a game tonight?')
    expect(out).toContain('reply number 1')
    const fresh = result.lines.find((l) => l.text.startsWith('2  wallqa'))
    expect(fresh?.tone).toBe('accent')
    expect(result.lines.find((l) => l.text.startsWith('1  tuck'))?.tone).toBe('dim')
  })

  it('names the reply to answer, standing in the thread', async () => {
    const { run } = harness(world(), unreadIn('poker', 11, 2))
    expect(text((await run('mail', THREAD)).lines)).toContain(
      'reply 2 <something> answers wallqa. reply <something> answers the post.',
    )
  })

  it('and how to get there, from anywhere else', async () => {
    const { run } = harness(world(), unreadIn('poker', 11, 2))
    const out = text((await run('mail', {})).lines)
    expect(out).toContain('go poker/11, then reply 2 <something> answers wallqa.')
    expect(out).toMatch(/^poker\/11 {2}ryan,/m)
  })

  it('lists other threads one line each, and prints nothing twice', async () => {
    const both = (rooms: Room[]) => [...unreadIn('poker', 11, 2)(rooms), ...unreadIn('music', 12, 1)(rooms)]
    const { run } = harness(world(), both)
    const out = text((await run('mail', {})).lines)
    expect(out).toMatch(/^music\/12 {2}marisol,/m)
    expect(out.split('push test reply, please ignore').length - 1).toBe(1)
  })

  it('falls back to the list when the thread cannot be read', async () => {
    const { run, env } = harness(world(), unreadIn('poker', 11, 2))
    env.getPost = async () => {
      throw new Error('offline')
    }
    const out = text((await run('mail', THREAD)).lines)
    expect(out).toMatch(/^poker\/11 {2}wallqa,/m)
    expect(out).toContain('push test reply, please ignore')
  })
})
