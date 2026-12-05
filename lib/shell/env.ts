/**
 * The seam between commands and data.
 *
 * Command handlers talk to this interface and nothing else, so the fixture
 * implementation and the Supabase one are interchangeable. Everything is async
 * because the real one is.
 *
 * Identity deliberately does not live here — the Session owns that (§3.9),
 * because who you are is a property of the conversation, not of the data.
 */

import { DEFAULT_ROOM, PEOPLE, ROOMS } from '@/lib/shell/fixtures'
import { PROFILE_PAGE } from '@/lib/shell/render'
import type {
  Post,
  PostHit,
  PostQuery,
  Profile,
  Room,
  RoomHit,
  RoomList,
  RoomSummary,
} from '@/lib/shell/model'

export interface PushState {
  verified: boolean
  /** Every device this account has alerts on, this one included. */
  devices: number
  thisDevice: boolean
}

export interface Presence {
  names: string[]
  guests: number
}

/** §4.1 — a reply to something you said, with the address to walk to. */
export interface MailItem {
  room: string
  postId: number
  author: string
  body: string
  createdAt: Date
}

/** One thing `doctor` checked, and what it found (§7 — the operator's day one). */
export interface Check {
  label: string
  ok: boolean
  note?: string
}

/** What `make` did, or why it could not. */
export type MadeRoom = { ok: true; slug: string } | { ok: false; reason: string }

/** What a report points at: a room, a post in it, or a reply under that post. */
export interface ReportTarget {
  room: string
  post?: number
  reply?: number
}

/**
 * What became of a report. `hidden` means it was the one that tipped it over
 * the threshold — or it was hidden already.
 */
export type Reported =
  /** `note` replaces the usual line — the demo uses it to say nothing was sent. */
  | { ok: true; outcome: 'reported' | 'already' | 'hidden'; note?: string }
  | { ok: false; reason: string }

export interface Env {
  listRooms(): Promise<RoomList>
  /**
   * §4.2, reopened — anybody verified may make a room, three a week.
   *
   * Every rule about who may and how often lives in `create_room`, not here:
   * this reports what the database decided. A refusal is a `reason` rather than
   * a throw because "you have made three this week" is an answer, not a fault.
   */
  makeRoom(slug: string, gloss: string, from?: string): Promise<MadeRoom>
  /**
   * Change what a room says it is for. Only its maker may, and only for rooms
   * somebody made — `describe_room` decides, and a refusal comes back as a
   * reason for the same reason `makeRoom`'s does.
   */
  describeRoom(slug: string, gloss: string): Promise<MadeRoom>
  /** Flag something for review. Every rule lives in `report_content`. */
  report(target: ReportTarget, reason: string): Promise<Reported>
  /**
   * Rooms by name or by what they are for.
   *
   * Once rooms are something people make, the lobby stops being the answer to
   * "what is here" — and a room nobody can find is a room that dies. Faded
   * rooms are included on purpose: this is the way back to one.
   */
  findRooms(term: string): Promise<RoomHit[]>
  /**
   * `feed` — what everybody is putting on their own wall, newest first.
   *
   * Walls are kept out of the lobby (§4.2), which worked and left a hole: a
   * wall is only found by already knowing whose it is, so anything said on one
   * reaches whoever thought to look. This is the one place they are all
   * visible, and every hit carries its real `~name/12` address because post
   * numbers are allocated per room and `2` on its own means nothing here.
   */
  readFeed(): Promise<PostHit[]>
  getRoom(slug: string): Promise<Room | undefined>
  /**
   * The page before the one you are looking at, oldest-first like every other
   * listing. Empty when you have reached the start of the room.
   *
   * A cursor rather than an offset: `beforePostNo` is the oldest address you
   * can currently see. Offsets shift under you when somebody posts while you
   * are reading back, which silently skips or repeats a post.
   */
  olderPosts(slug: string, beforePostNo: number): Promise<Post[]>
  getPost(slug: string, id: number): Promise<Post | undefined>
  who(roomSlug: string | undefined): Promise<Presence>
  /** §4.8 — the pipe's source. Crosses rooms, so hits carry their address. */
  searchPosts(query: PostQuery): Promise<PostHit[]>
  /** §4.1 — how many replies are waiting. Zero for anyone without a name. */
  mailCount(): Promise<number>
  /** §4.1 — the replies themselves. Reading them marks them read. */
  readMail(): Promise<MailItem[]>
  /**
   * §4.1, decided differently — whether a daily email is switched on.
   *
   * Reading and writing are separate calls rather than one toggle, because
   * `notify` with no argument has to be able to answer "am I?" without changing
   * it. A toggle makes the answer to a question a side effect.
   */
  notifyState(): Promise<boolean>
  setNotify(on: boolean): Promise<{ ok: true; on: boolean } | { ok: false; reason: string }>
  /**
   * Alerts. `pushState` is null wherever this database cannot do them yet, which
   * is also how the browser learns not to offer them. The rest quietly do
   * nothing there.
   */
  /**
   * The occasional update from the team, opt-in. Null wherever this database
   * cannot record it yet, which is also how signup knows not to ask.
   */
  newsState(): Promise<boolean | null>
  setNews(on: boolean, via: 'signup' | 'news on'): Promise<{ ok: true } | { ok: false; reason: string }>
  pushState(endpoint: string | null): Promise<PushState | null>
  pushSubscribe(device: {
    endpoint: string
    key: string
    auth: string
  }): Promise<{ ok: true; replaced: boolean } | { ok: false; reason: string }>
  pushUnsubscribe(endpoint: string): Promise<void>
  pushOffEverywhere(): Promise<void>
  pushTouch(endpoint: string): Promise<void>
  /**
   * §3.10 — somebody, as a view. The posts come back as hits, carrying their
   * real addresses, because a profile is a way back into rooms and not a room.
   */
  getProfile(name: string): Promise<Profile | undefined>
  /**
   * What is true about this deployment right now.
   *
   * Exists because two separate failures — an unapplied migration and a magic
   * link that never worked — presented as the same sentence on screen, and
   * neither could be told apart from "the fix is not deployed yet" without
   * reading server logs nobody has open.
   */
  diagnose(): Promise<Check[]>
}

/** Somebody the fixtures know about. Mutable in demo mode — see `fixtureEnv`. */
export type FixturePerson = {
  name: string
  joinedAt: Date
  verified: boolean
  nameChangedHands?: Date
}

/**
 * Mirrors `reserved_slugs` in the schema — every one a real path under app/.
 *
 * Exported so a test can compare it against the migrations rather than against
 * somebody remembering to.
 */
export const RESERVED_SLUGS = new Map([
  ['lobby', 'the lobby lives there'],
  ['about', 'that is a route'],
  ['api', 'that is a route'],
  ['auth', 'that is a route'],
  ['legal', 'that is a route'],
  ['terms', 'that is a route'],
  ['privacy', 'that is a route'],
  ['icon', 'that is a route'],
  ['apple-icon', 'that is a route'],
  ['opengraph-image', 'that is a route'],
  ['feed', 'that is the wall feed'],
  ['unsubscribe', 'that is a route'],
  ['hello', 'that is a route'],
  ['admin', 'that is a route'],
])

/** §4.2's fade, matching the interval in the lobby query. */
const FADE_MS = 14 * 24 * 60 * 60 * 1000

/**
 * How much of a room you get at once.
 *
 * It was 30, hard-coded in `supabaseEnv` and nowhere else — and the fixture
 * applied no limit at all, so a 500-post room came back with all 500 posts in
 * tests and 30 on the real site. Nothing at any level could see the truncation,
 * which is why the missing "there is more" line went unnoticed for the life of
 * the project. One constant, used by both, is the fix for that class.
 *
 * 60 rather than 30 because the number was never chosen on merit: the ceiling
 * came from `MAX_LINES`, which came from the scrollback re-rendering on every
 * keystroke. That cost is gone (see components/Terminal.tsx), so this is now
 * set by what is useful — roughly 200 lines, eight screens on a phone, and
 * about seven pages inside the scrollback cap so `older` can walk a long way
 * back without trimming away where you started.
 */
/**
 * How many rooms the lobby asks the database for.
 *
 * Not how many it shows — `renderRoomList` decides that, and shows far fewer.
 * This is the size of the page, and it exists because the lobby used to fetch
 * the whole table: 310 rooms measured at 65 KB of JSON on every boot, to draw
 * twelve lines.
 *
 * Generous on purpose. The fetch cannot know how many curated rooms there are
 * before it runs, and curated rooms are never dropped, so the page has to be
 * comfortably larger than that set plus the handful of made rooms the lobby
 * has slots for. Forty leaves room for the curated list to keep growing
 * without the made ones quietly falling off the end of the page.
 */
export const LOBBY_FETCH = 40

export const ROOM_PAGE = 60

/**
 * In-memory Env over the §5 seed content, for tests and the mobile gate.
 *
 * `people` is read at call time rather than copied, so the demo can hand in an
 * array it pushes to. Without that, somebody who signs up in fixtures mode has
 * no page of their own — and their own page is the only place a wall can be
 * tried at all.
 */
export function fixtureEnv(
  rooms: Room[] = ROOMS,
  people: readonly FixturePerson[] = PEOPLE,
): Env {
  const visiblePosts = (room: Room): Post[] =>
    // §3.10 — commons keeps nothing. The real enforcement is the select policy
    // in the schema; this mirrors it so the fixture behaves the same way.
    room.ephemeral
      ? room.posts.filter((p) => Date.now() - p.createdAt.getTime() < 24 * 60 * 60 * 1000)
      : room.posts

  const newestAt = (room: Room): number =>
    visiblePosts(room).reduce((at, post) => Math.max(at, post.createdAt.getTime()), 0)

  // `room_is_alive`. A fixture room records no creation time, so an empty one
  // counts as just made, which is the only way one gets here empty.
  const alive = (room: Room): boolean =>
    room.madeBy === undefined || newestAt(room) === 0 || Date.now() - newestAt(room) < FADE_MS

  const livingParent = (room: Room): boolean =>
    room.fromRoom !== undefined && rooms.some((r) => r.slug === room.fromRoom && alive(r))

  // Demo-only, and per session: nothing is stored and nothing is sent.
  // On, like the database. A demo that shows `notify` as off would teach the
  // opposite of what the real site does, and the whole point of the demo is
  // that somebody arriving afterwards finds the same place.
  let notifying = true
  // Off, like the real thing: nobody has said yes until they do.
  let news = false

  // Named rather than returned inline, so getProfile can reuse searchPosts
  // instead of restating the query that decides what a person's posts are.
  const env: Env = {
    async listRooms() {
      /*
       * `feed`'s line comes from the walls, because it has no posts of its own
       * — the same thing `room_overview` does with a lateral that looks at
       * walls for that one row. Without it the fixture reads "quiet in here"
       * under the busiest thing on the site while the real one does not, which
       * is the fixture lying in the direction that matters: the demo and the
       * e2e suite would both certify a lobby the site does not have.
       */
      const newestOnAWall = rooms
        .filter((room) => room.owner !== undefined)
        .flatMap((room) => room.posts)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]

      // Walls are rooms everywhere except here (§4.2). The real Env gets this
      // for free — `room_overview` filters on `owner_id is null` — and this
      // mirrors it so the lobby reads the same against fixtures.
      const listable = rooms.filter(
        (room) => room.owner === undefined && (room.madeBy === undefined || !livingParent(room)),
      )

      const summaries = listable.map((room) => {
        const latest = room.slug === 'feed' ? newestOnAWall : visiblePosts(room)[0]
        return {
          slug: room.slug,
          gloss: room.gloss,
          ephemeral: room.ephemeral,
          curated: room.madeBy === undefined,
          latest: latest
            ? { author: latest.author, body: latest.body, createdAt: latest.createdAt }
            : undefined,
        }
      })

      /*
       * Paged and counted, like the database. Curated first, then the liveliest
       * of what people have made — the same order `supabaseEnv` asks for.
       *
       * This decides which rooms are on the page, not what the lobby looks
       * like: `renderRoomList` sorts the ones it shows into one list by last
       * activity, so nothing about this order reaches the screen.
       *
       * The demo has nine rooms and will never reach the cap, which is exactly
       * why this is here: a fixture that returns the whole table while the site
       * returns a page is how a room listing hid its own truncation for weeks.
       * Small is allowed; a different shape is not.
       */
      const liveliest = (a: RoomSummary, b: RoomSummary) =>
        (b.latest?.createdAt.getTime() ?? 0) - (a.latest?.createdAt.getTime() ?? 0)
      const page = [
        ...summaries.filter((room) => room.curated),
        ...summaries.filter((room) => !room.curated).sort(liveliest),
      ].slice(0, LOBBY_FETCH)

      return { rooms: page, total: summaries.length }
    },
    async getRoom(slug) {
      const room = rooms.find((r) => r.slug === slug)
      if (!room) return undefined

      /*
       * The page, and only the page.
       *
       * This returned every post a room had, while `supabaseEnv` has always
       * capped it. A 500-post room therefore came back with 500 posts in every
       * test and 60 on the real site, so no suite at any level could see
       * truncation — which is exactly why a room silently showing a slice, with
       * no way back and nothing saying so, survived to be noticed by hand.
       *
       * Fixtures are allowed to be small. They are not allowed to be a
       * different shape from the thing they stand in for.
       */
      const visible = visiblePosts(room)
      return {
        ...room,
        // Hidden rooms are excluded here as in `rooms_from`, so §6's lever
        // reaches this listing too.
        grewOut: rooms
          .filter((other) => other.fromRoom === room.slug)
          // Liveliest first, as `rooms_from` does, because the list has a cap.
          .sort((a, b) => newestAt(b) - newestAt(a))
          .map((other) => ({ slug: other.slug, gloss: other.gloss })),
        posts: visible.slice(0, ROOM_PAGE),
        more: visible.length > ROOM_PAGE,
      }
    },

    async olderPosts(slug, beforePostNo) {
      const room = rooms.find((r) => r.slug === slug)
      if (!room) return []
      // Newest-first, like the query — the renderer is what reverses it. And
      // keyed on the address rather than a position, for the same reason.
      return visiblePosts(room)
        .filter((post) => post.id < beforePostNo)
        .sort((a, b) => b.id - a.id)
        .slice(0, ROOM_PAGE)
    },
    async getPost(slug, id) {
      const room = rooms.find((r) => r.slug === slug)
      if (!room || room.ephemeral) return undefined
      return room.posts.find((p) => p.id === id)
    },
    async who() {
      return { names: ['jameson', 'marisol', 'tuck'], guests: 2 }
    },

    async makeRoom(slug, gloss, from) {
      /*
       * The checks are in the order `create_room` does them, and that ordering
       * is part of what is being mirrored rather than an accident of writing.
       * `feed` is both a reserved name and an existing room; checking existence
       * first answered "feed already exists" where the database says "feed is
       * spoken for — that is the wall feed", and a fixture that disagrees about
       * *which* refusal somebody gets is still a fixture that lies.
       */
      const clean = slug.trim().toLowerCase()

      if (!/^[a-z0-9-]{2,24}$/.test(clean)) {
        return {
          ok: false,
          reason: 'a room name is 2 to 24 characters of a-z, 0-9 and -. nothing else, and no spaces.',
        }
      }
      // Mirrors `reserved_slugs`. Without it the demo would happily make a room
      // the real site refuses, which is the direction a fixture must never lie
      // in: somebody tries it here, it works, and then it does not.
      const reserved = RESERVED_SLUGS.get(clean)
      if (reserved) return { ok: false, reason: `${clean} is spoken for — ${reserved}.` }

      if (rooms.some((room) => room.slug === clean)) {
        return { ok: false, reason: `${clean} already exists. try: go ${clean}` }
      }
      // Somebody's name is not available as a room — §4.6's impersonation
      // argument is about the reader, and a room in the lobby wearing a
      // person's name is aimed squarely at them.
      if (people.some((person) => person.name === clean)) {
        return { ok: false, reason: `${clean} is somebody's name. try: go ~${clean} to see them.` }
      }
      const length = gloss.trim().length
      if (length < 3 || length > 100) {
        return {
          ok: false,
          reason: `a room’s description is 3 to 100 characters, and this is ${length}.`,
        }
      }
      /*
       * Where it grew out of, checked the way `create_room` checks it: a parent
       * that is not a real room, or is a wall, or is this room, is dropped and
       * the room is still made. It is a label rather than a permission.
       */
      const parent = (from ?? '').trim().toLowerCase()
      const grewFrom =
        parent !== '' &&
        parent !== clean &&
        !parent.startsWith('~') &&
        rooms.some((room) => room.slug === parent)
          ? parent
          : undefined

      // Pushed onto the same array the rest of this Env reads, so the demo can
      // make a room and then walk into it. Nothing is stored anywhere.
      rooms.push({
        slug: clean,
        gloss: gloss.trim(),
        ephemeral: false,
        madeBy: 'you',
        fromRoom: grewFrom,
        posts: [],
      })
      return { ok: true, slug: clean }
    },

    /*
     * The demo has one person in it, and a room it made is marked `madeBy:
     * 'you'` above — so "only whoever made it" is that. Seeded rooms have no
     * maker and play the part of the ten that came with the building. Same
     * refusals, in the same order, as `describe_room`.
     */
    async describeRoom(slug, gloss) {
      const clean = slug.trim().toLowerCase()
      const room = rooms.find((r) => r.slug === clean)
      if (!room) return { ok: false, reason: `no room called ${clean}` }
      if (room.owner !== undefined) {
        return { ok: false, reason: 'a wall says what its person is saying, and that is not changed here.' }
      }
      if (room.madeBy === undefined) {
        return {
          ok: false,
          reason: `${clean} is one of the rooms that came with the building, so it keeps its description.`,
        }
      }
      if (room.madeBy !== 'you') {
        return { ok: false, reason: `only whoever made ${clean} can change what it says it is for.` }
      }
      const length = gloss.trim().length
      if (length < 3 || length > 100) {
        return { ok: false, reason: `a room’s description is 3 to 100 characters, and this is ${length}.` }
      }
      room.gloss = gloss.trim()
      return { ok: true, slug: clean }
    },

    /*
     * The demo reports nothing anywhere — there is nobody to review it — but it
     * checks the address the way the database does, so somebody trying the
     * command learns whether they aimed it right.
     */
    async report(target) {
      const room = rooms.find((r) => r.slug === target.room.trim().toLowerCase())
      const address = `${target.room}${target.post ? `/${target.post}` : ''}${target.reply ? `#${target.reply}` : ''}`
      if (!room) return { ok: false, reason: `there is nothing at ${address}` }
      if (target.post !== undefined) {
        const post = room.posts.find((p) => p.id === target.post)
        if (!post || (target.reply !== undefined && !post.replies.some((r) => r.id === target.reply))) {
          return { ok: false, reason: `there is nothing at ${address}` }
        }
      } else if (room.owner !== undefined) {
        return { ok: false, reason: 'that is somebody\u2019s wall. report a post on it rather than the wall itself.' }
      } else if (room.madeBy === undefined) {
        return { ok: false, reason: `${address} came with the building — if something in it is wrong, report the post.` }
      }
      if (room.ephemeral) {
        return { ok: false, reason: 'commons keeps nothing — whatever it is will be gone within a day.' }
      }
      return {
        ok: true,
        outcome: 'reported',
        note: `nothing was sent — this is a demo. on the real site, ${address} would be reported.`,
      }
    },

    async readFeed() {
      return rooms
        .filter((room) => room.owner !== undefined)
        .flatMap((room) =>
          room.posts.map((post) => ({
            room: room.slug,
            id: post.id,
            author: post.author,
            body: post.body,
            createdAt: post.createdAt,
            replies: post.replies.length,
          })),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    },

    async findRooms(term) {
      const needle = term.trim().toLowerCase()
      return rooms
        .filter((room) => room.owner === undefined)
        .filter(
          (room) =>
            needle === '' ||
            room.slug.toLowerCase().includes(needle) ||
            room.gloss.toLowerCase().includes(needle),
        )
        .map((room) => {
          const posts = visiblePosts(room)
          const newest = posts[0]?.createdAt
          return {
            slug: room.slug,
            gloss: room.gloss,
            curated: room.madeBy === undefined,
            // The same fortnight the lobby query uses. Hard-coded `true` here
            // meant the "quiet, so it's not in the lobby" line could never be
            // reached against fixtures, and therefore never seen by a test.
            inLobby:
              room.madeBy === undefined ||
              (newest !== undefined && Date.now() - newest.getTime() < FADE_MS && !livingParent(room)),
            ...(livingParent(room) ? { listedIn: room.fromRoom } : {}),
            posts: posts.length,
            latestAt: newest,
          }
        })
        .sort((a, b) => Number(b.curated) - Number(a.curated))
    },

    async mailCount() {
      return 0
    },

    async readMail() {
      return []
    },

    /*
     * The demo remembers it for the session and sends nothing, which is the
     * whole truth of what the fixture build can do. Answering a flat `false` to
     * `setNotify` would make `notify on` look broken; answering `true` and
     * forgetting would make it look like it had not saved.
     */
    async notifyState() {
      return notifying
    },
    async setNotify(on: boolean) {
      notifying = on
      return { ok: true as const, on }
    },

    // The demo remembers the answer for the session, like notify, and sends nothing.
    async newsState() {
      return news
    },
    async setNews(on: boolean) {
      news = on
      return { ok: true as const }
    },

    // The demo sends nothing, so it has no alerts to offer.
    async pushState() {
      return null
    },
    async pushSubscribe() {
      return { ok: false as const, reason: 'push notifications aren’t switched on here yet.' }
    },
    async pushUnsubscribe() {},
    async pushOffEverywhere() {},
    async pushTouch() {},

    async searchPosts(query) {
      const hits = rooms
        // Ephemeral rooms are skipped: their posts have no permanent address,
        // so a result from commons would be something you cannot `go` to.
        .filter((room) => !room.ephemeral && (query.room === undefined || room.slug === query.room))
        .flatMap((room) =>
          room.posts.flatMap((post) => [
            {
              room: room.slug,
              id: post.id,
              author: post.author,
              body: post.body,
              createdAt: post.createdAt,
              isReply: false,
            },
            /*
             * Replies too, and this is not decoration. The e2e suite runs
             * entirely against this Env, so anything it gets wrong is a green
             * suite over a broken site — and `search_said` covering replies
             * while this did not would have made "find reaches replies" a claim
             * proved only in the database suite and false in the app.
             *
             * The address is the post's, because a reply has none of its own
             * (§4.3), which is exactly what the real one returns.
             */
            ...post.replies.map((reply) => ({
              room: room.slug,
              id: post.id,
              author: reply.author,
              body: reply.body,
              createdAt: reply.createdAt,
              isReply: true,
              replyNo: reply.id,
            })),
          ]),
        )
        .filter((hit) => query.by === undefined || hit.author === query.by)
        .filter(
          (hit) =>
            query.text === undefined || hit.body.toLowerCase().includes(query.text.toLowerCase()),
        )
        .filter((hit) => query.since === undefined || hit.createdAt >= query.since)
        .filter((hit) => query.before === undefined || hit.createdAt < query.before)

      hits.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      return hits.slice(0, query.limit)
    },

    async diagnose() {
      return [{ label: 'data', ok: true, note: 'fixtures — nothing here is real' }]
    },

    async getProfile(name) {
      const person = people.find((p) => p.name === name.toLowerCase())
      if (!person) return undefined
      return {
        name: person.name,
        joinedAt: person.joinedAt,
        verified: person.verified,
        nameChangedHands: person.nameChangedHands,
        // The same query `find --by=marisol` runs, which is what keeps a
        // profile from being able to show anything a search could not.
        posts: await env.searchPosts({ by: person.name, limit: PROFILE_PAGE }),
      }
    },
  }

  return env
}

export { DEFAULT_ROOM }
