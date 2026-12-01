import type { Env } from '@/lib/shell/env'
import type { Session } from '@/lib/shell/session'
import type { Line } from '@/lib/shell/types'

/**
 * The occasional update from the team. Opt-in: nobody gets one who did not type
 * yes, and nothing counts as yes but yes.
 *
 * Asked once, at the end of signup, after the account exists and the sentence
 * held across it has been posted, so it is the last thing on the screen. As an
 * offer rather than a question: y or n answer it, and anything else runs as
 * itself and records nothing. Somebody who presses Enter on the line handed back
 * to them, or types `look`, has not said yes.
 */

const YES: Line[] = [
  { text: 'yes, then. the occasional update from the team, now and then.', tone: 'accent' },
  { text: 'news off stops them, and so does the link at the bottom of every one.', tone: 'faint' },
]

const NO: Line[] = [{ text: 'no updates, then. news on, if you change your mind.', tone: 'faint' }]

export async function offerNews(env: Env, session: Session): Promise<Line[]> {
  const state = await env.newsState().catch(() => null)
  // Not switched on here, or already yes: nothing to ask.
  if (state !== false) return []

  session.offer(
    async () => {
      const result = await env.setNews(true, 'signup')
      return result.ok ? YES : [{ text: result.reason, tone: 'error' }]
    },
    () => NO,
  )
  return [
    { text: '' },
    { text: 'want the occasional update from the team? yes or no.', tone: 'accent' },
    { text: 'only if you say yes. anything else you type just carries on.', tone: 'faint' },
  ]
}

/** `news`, `news on` and `news off`. */
export async function news(env: Env, word: string): Promise<Line[]> {
  if (word === '') {
    const state = await env.newsState()
    if (state === null) return [{ text: 'updates from the team aren’t switched on here yet.', tone: 'faint' }]
    return state
      ? [{ text: 'on — the occasional update from the team. news off stops it.', tone: 'accent' }]
      : [{ text: 'off. news on if you want the occasional update from the team.', tone: 'faint' }]
  }
  if (word === 'on' || word === 'yes') {
    const result = await env.setNews(true, 'news on')
    return result.ok ? YES : [{ text: result.reason, tone: 'error' }]
  }
  if (word === 'off' || word === 'no' || word === 'stop') {
    const result = await env.setNews(false, 'news on')
    return result.ok
      ? [{ text: 'off. no updates from the team.', tone: 'accent' }]
      : [{ text: result.reason, tone: 'error' }]
  }
  return [{ text: `news on, or news off. not "${word}".`, tone: 'error' }]
}
