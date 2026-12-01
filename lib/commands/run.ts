import { parse } from '@/lib/commands/parse'
import {
  CHIP_SETS,
  COMMANDS,
  findCommand,
  nearestCommand,
  OWN_WALL_CHIPS,
} from '@/lib/commands/registry'
import type { Env } from '@/lib/shell/env'
import { offerAfterSaying } from '@/lib/pwa/push'
import { offerNews } from '@/lib/commands/news'
import type { Session } from '@/lib/shell/session'
import type { Chip, Context, Line, Location, RunOptions, RunResult, Runner } from '@/lib/shell/types'
import { contextOf } from '@/lib/shell/types'

/**
 * The echo of what somebody typed, and which half of it recedes.
 *
 * Every command echo is dimmed so the answer stands out, and that is right for
 * the twenty-three verbs whose argument is an instruction: type `go music` and
 * the answer is the point, so the instruction should get out of the way.
 *
 * `say` and `reply` are the two where the argument is not an instruction but
 * the product. Dimming them the same way rendered somebody's own sentence at
 * 9.1:1 against the background, while the same words read back in the room a
 * moment later were 14.0:1 — the site using its brightness hierarchy to rank a
 * contribution below the reading of it. Reported exactly that way: "it doesn't
 * look like a typical sent message... the font isn't white."
 *
 * So the prompt and the verb recede and the sentence does not. One line, in the
 * order it was typed, with nothing repeated — splitting it into two would make
 * this a chat client rather than a terminal, and re-printing the words
 * underneath would show them twice.
 */
export function echoOf(input: string, label: string): Line {
  const parsed = parse(input)

  // Not a contribution, or not a command at all — a typo still echoes, and
  // still recedes, because what it produced is the interesting part.
  if (!parsed?.command?.contributes || parsed.arg === '') {
    return { text: `${label} ${input}`, tone: 'echo' }
  }

  /*
   * A reply's aim goes in the quiet half with the verb.
   *
   * `reply 2 you are right` — the `2` is an address, not part of the sentence.
   * It is a thing the person typed, but it is not a thing they *said*, and the
   * bright half of this line is for what they said. Left in the sentence it
   * reads as the first word of the reply, which is exactly what somebody
   * scanning the thread later would have to un-read.
   *
   * `music/12` is the same thing one step further out — the form that answers a
   * post from anywhere without opening it — and it is if anything more
   * important to lift out, because an address left in the bright half reads as
   * a link somebody typed on purpose.
   *
   * Only for `reply`, and only when there are words after the aim, which is the
   * same test the handler applies before treating it as an aim at all.
   */
  const aimed =
    parsed.command.verb === 'reply' &&
    /^(\d{1,6}|[^/\s]+\/\d{1,6})\s+([\s\S]+)$/.exec(parsed.arg)
  if (aimed) {
    return { prefix: `${label} ${parsed.head} ${aimed[1]} `, text: aimed[2], tone: 'echo' }
  }

  // `parsed.head` rather than the verb, so somebody who typed an alias sees the
  // alias. The echo is a record of what happened, not a correction of it.
  return { prefix: `${label} ${parsed.head} `, text: parsed.arg, tone: 'echo' }
}

/**
 * Turns typed text into lines, going through the registry for everything.
 *
 * §3.7 — errors teach: unknown input guesses the nearest verb *and shows its
 * description*, wrong-context commands name the fix. There are no error codes
 * and nothing ever says "invalid syntax".
 */
export function createRunner(
  env: Env,
  ephemeralRooms: readonly string[],
  session: Session,
): Runner {
  /*
   * Every result carries the compose state, not only the ones that change it.
   *
   * The indicator above the prompt is the only thing telling somebody that
   * what they type is going into a draft rather than being run — and unlike the
   * signup questions, nothing is being asked to remind them. A field that
   * appeared only when it changed would leave a stale count on screen, which is
   * worse than showing none: it would say "still writing" after the post had
   * gone.
   */
  const answer = async (result: RunResult): Promise<RunResult> => ({
    ...result,
    composing: session.composing(),
  })

  return async (
    input: string,
    location: Location,
    options?: RunOptions,
  ): Promise<RunResult> => {
    // §3.9 — mid-signup, what you type is an answer, not a command. Without
    // this, a name like "read" would be parsed as a verb and swallowed.
    //
    // Only for input a person actually typed: anything the shell issues itself
    // must stay a command, or navigating during signup answers the question
    // for you.
    /*
     * Out of a name question by typing what you meant to do.
     *
     * QA: no way out of "what do you want to be called?" short of knowing to
     * type cancel. A name has no spaces, so `go music` or `say hi` there cannot
     * be an answer — it is somebody who forgot they were being asked, or never
     * noticed. It cancels the question, says so, and runs. A bare command word
     * stays an answer (somebody may be called `look`) and is confirmed as one.
     */
    /*
     * An offer first, and before anything is awaited: `y` may have to ask the
     * browser a question that it only allows straight after a key press. Any
     * other line clears the offer and carries on below as itself.
     */
    if (options?.typed !== false) {
      const offered = session.takeOffer(input)
      if (offered) return answer({ lines: await offered })
    }

    let left: Line[] = []
    if (session.asksForName() && options?.typed !== false && /\s/.test(input.trim())) {
      const meant = parse(input)
      if (meant?.command && meant.command.verb !== 'login') left = session.cancel()
    }
    /*
     * After something that can be answered, perhaps offer alerts. Here rather
     * than in `say` and `reply` because it is about what landed, and `write`
     * finishes through the question path below.
     */
    const out = async (result: RunResult) => {
      const offer = session.takeSaid() ? await offerAfterSaying(env, session).catch(() => []) : []
      const lines = [...left, ...result.lines, ...offer]
      return answer(lines.length === result.lines.length ? result : { ...result, lines })
    }

    if (session.isAsking() && options?.typed !== false) {
      const { lines, identity, retry, location: moved, answered } = await session.answer(input)
      // An account was just made: signup ends on the one offer of team updates.
      if (session.takeJoined()) {
        const asked = await offerNews(env, session).catch(() => [])
        return out({ lines: [...lines, ...asked], identity, retry, location: moved, answered })
      }
      // `location` because an answer can now move you: naming what a room is
      // for opens it and walks you in, and dropping it here left the lines
      // saying "you are in it" while the prompt still named the old room.
      return out({ lines, identity, retry, location: moved, answered })
    }

    const parsed = parse(input)
    if (!parsed) return out({ lines: [] })

    const context = contextOf(location, ephemeralRooms)

    // Resolved at most once, and only if something asks. See HandlerArgs.hint.
    let hinted: Promise<string> | undefined
    const hint = () => (hinted ??= roomHint(env))

    if (!parsed.command) {
      // QA: `cancel` with nothing open answered `i don't know "cancel"` — on
      // the one word every question on the site tells you to type. It is not
      // a command (it would sit in help doing nothing), so it is caught here.
      if (/^(cancel|nevermind|never mind|quit|stop)$/i.test(input.trim())) {
        return out({ lines: session.cancel() })
      }

      /*
       * `reply/5 that is the bit i meant` — a slash where a space belongs.
       *
       * This is exactly how the feature was asked for, and it is the one
       * spelling it cannot have: `music/12` already means "post 12 in music",
       * so `reply/5` reads as post 5 in a room called reply. A "did you mean
       * repay?" is useless here — the person has the right verb and the right
       * number and one wrong character, so the answer is their own line back
       * with the character fixed, ready to run.
       */
      const slashed = /^([a-z]+)\/(\d{1,6})$/i.exec(parsed.head)
      const meant = slashed && findCommand(slashed[1])
      if (slashed && meant) {
        return out({
          lines: [
            {
              text: `the number goes after a space — try: ${slashed[1]} ${slashed[2]}${
                parsed.arg === '' ? '' : ` ${parsed.arg}`
              }`,
              tone: 'error',
            },
          ],
        })
      }

      const near = nearestCommand(parsed.head)
      return out({
        lines: [
          {
            text: near
              ? `i don’t know "${parsed.head}". did you mean ${near.verb} — ${near.gloss(context)}?`
              : `i don’t know "${parsed.head}". type help to see what you can type from here.`,
            tone: 'error',
          },
        ],
      })
    }

    if (!parsed.command.contexts.includes(context)) {
      return out({
        lines: [{ text: parsed.command.wrongContext(context, await hint()), tone: 'error' }],
      })
    }

    const result = await parsed.command.run({
      arg: parsed.arg,
      location,
      context,
      env,
      hint,
      session,
      typed: parsed.head,
    })

    /*
     * Words that did not send go back in the prompt *as a line that runs*.
     *
     * Handlers return the argument, because that is all they have — and the
     * argument alone is not a command. `say four pounds of tomatoes` failing
     * put `four pounds of tomatoes` in the prompt, and pressing Enter, which is
     * the only thing anybody does next, answered `i don't know "four"` and took
     * the sentence with it. §3.9's proudest mechanic, defeated by the keystroke
     * it was built for.
     *
     * Here rather than in each handler because here is where the verb was
     * removed. `parsed.head` is what they typed, so an alias comes back as the
     * alias.
     */
    if (result.retry === undefined) return out(result)
    return out({ ...result, retry: `${parsed.head} ${result.retry}` })
  }
}

/** A real room to name in an error, so "try: go music" is never a dead end. */
async function roomHint(env: Env): Promise<string> {
  const { rooms } = await env.listRooms()
  return rooms.find((room) => !room.ephemeral)?.slug ?? rooms[0]?.slug ?? 'commons'
}

/** §3.6 — the palette, derived from the registry so it can never drift from it. */
export function createChipsFor(ephemeralRooms: readonly string[]) {
  return (location: Location, name: string | null = null): readonly Chip[] =>
    chipsForContext(
      contextOf(location, ephemeralRooms),
      // Your own page is the one profile with a `say` on it, because it is the
      // one wall you may start something on.
      location.person !== undefined && location.person === name,
    )
}

export function chipsForContext(context: Context, ownWall = false): readonly Chip[] {
  const verbs = context === 'person' && ownWall ? OWN_WALL_CHIPS : CHIP_SETS[context]
  return verbs.map((verb) => {
    const command = findCommand(verb)
    if (!command) throw new Error(`palette names an unknown command: ${verb}`)
    return { verb: command.verb, gloss: command.gloss(context), insert: command.insert(context) }
  })
}

export { COMMANDS }
