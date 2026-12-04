# Changing it

Four documents, and this is the third of them:

| | |
|---|---|
| [`thewall-sh-decision-doc.md`](./thewall-sh-decision-doc.md) | what was argued. Never edited, including the parts decided differently since |
| [`README.md`](./README.md) | what it is, and why each decision is what it is |
| **this file** | where things live, and what to do to change one |
| [`GOING-LIVE.md`](./GOING-LIVE.md) | getting it in front of people, and turning it off |

The README answers "why is it like this". This answers "I want to add a verb —
what do I edit, and what will bite me". It is a checklist, not an argument.

**There is a user-facing rundown, and it is not a command reference.**
`/about` — `lib/guide/about.ts` for the prose, `app/about/page.tsx` for the
page — says what the place is, walks a newcomer through it in numbered steps,
and says why it is a prompt. The things to type in those steps are data, and
`about.test.ts` runs each one through the real commands; `find`'s options come
from the table `help all` prints, without the pipe (§4.8).

That was argued against here for a while, on the grounds that a hand-written
command list drifts away from the registry and leaves two answers to one
question with one of them wrong. The argument is right about a *reference* and
says nothing about the rest: it answers "what can I type" and has nothing for
somebody looking at a command prompt on a social site and wondering what they
have found. So the objection is answered rather than overruled — **the list of
verbs on that page is generated from `COMMANDS`**, and `lib/guide/about.test.ts`
fails if the prose grows its own copy.

Two rules for it. It renders `gloss`, never `detail`, because `find`'s detail
carries the pipe example and §4.8 asks that the pipe stay undiscovered rather
than published under a heading reading "everything you can type". And hidden
commands stay off it entirely.

Everything else still holds: if something is unclear *while using it*, the fix
goes in a `gloss` or a `detail`, not into that page.

---

## The shape, in one paragraph

A **command registry** turns typed text into **lines**. Commands read and write
through one interface, **`Env`**, which has two implementations — memory and
Supabase — and never learns which one it has. Where you are standing is a single
value, **`Location`**, which drives the prompt, the palette, the valid command
set and the URL at once. Identity lives in **`Session`**, not in `Env`, because
who you are is a property of the conversation. Everything a person could type
their way into is enforced in the **database**, not in the client.

```
Terminal.tsx ──typed text──> run.ts ──parse──> registry.ts ──> Env ──> Supabase
     ^                                              |                    or
     └──────────────── Line[] ─────────────────────┘                 fixtures
```

## The map

**The shell** — everything that is true whether or not there is a database.

| File | What it owns |
|---|---|
| `lib/shell/types.ts` | `Location`, `Context`, `Line`, and the URL ↔ location functions |
| `lib/shell/model.ts` | `Room`, `Post`, `Reply`, `Profile` — the domain shapes |
| `lib/shell/render.ts` | shapes → `Line[]`. All §3.2 indentation lives here |
| `lib/shell/env.ts` | the `Env` interface, and the in-memory implementation |
| `lib/shell/fixtures.ts` | the §5 seed content, in memory |
| `lib/shell/session.ts` | §3.9 — the held sentence, the signup questions, your name |
| `lib/shell/boot.ts` | the first screen's reads, started together rather than in a row |
| `lib/shell/errors.ts` | anything thrown → something a person can act on |
| `lib/shell/themes.ts` | §4.5 — the four palettes and their tokens |
| `lib/pwa/install.ts` | adding it to a home screen, and the two platforms that differ |

**Commands.**

| File | What it owns |
|---|---|
| `lib/commands/registry.ts` | **THE table.** Every verb, and every handler |
| `lib/commands/run.ts` | typed text → the right handler; the palette |
| `lib/commands/parse.ts` | head + argument, and alias resolution |
| `lib/commands/pipeline.ts` | §4.8 — `\|`, and the `--flag` parser |

**Data.**

| File | What it owns |
|---|---|
| `lib/data/supabaseEnv.ts` | the reading half — the `Env` the site actually runs on |
| `lib/data/writer.ts` | the writing half — posts, replies, renames |
| `lib/data/live.ts` | realtime: presence, and posts arriving while you stand there |
| `lib/supabase/{client,server,reader}.ts` | the three clients: browser, route handler, and unauthenticated read |

**An instruction has to name the shortest form that works from where somebody
is standing.** `mail` printed `reply kitchen/6 <something>` whether or not you
were in kitchen, where `reply 6` is the whole of it — reported as "I know it
still works, but not the fastest way to do it while inside of a room." Any line
that suggests an address needs to know where it is being read: compare
`location.room`, not the context, because a wall is a room and `~marisol/2`
shortens to `2` on it for exactly the same reason.

**A line may not point at something that is not always printed above it.**
`who` closed with "you're one of them — say something and you'll be on the
list", and both halves are references to other lines. "The list" meant the
comma-separated names two rows up; "them" meant the guest count. Neither is
always there — presence answers `{ names: [], guests: 0 }` whenever the channel
is not open, and then the output reads "nobody signed in right now" followed by
a claim to be one of them, on a list nothing is on. Reported as "say something
and you'll be on the list? what list?"

The fix is the general one: say the thing rather than referring to it, and reuse
the words of the line you mean so the connection survives that line being
absent. It now reads "you're reading without a name — say something and you'll
be asked what to call you", which is true on its own and names what actually
happens next.

**An instruction printed under a list has to be true of the whole list.** A
profile closed with "these live in rooms — go poker, then go 4", built from
whichever post was newest and printed under posts spanning several rooms. It was
right for one line and wrong for the rest, which is worse than saying nothing:
somebody who follows it once and finds it works learns a rule that then fails.
A whole address works from anywhere, so the one-step form is true of every line
and needs no branch for walls either. When a closing line names an example, make
sure it is an example of a rule rather than a route.

**Never decorate a value before comparing it.** Live arrivals suppress your own
posts by comparing the author to your name — and the caller built the display
string first, `20  ryan`, and passed that as the author. So the comparison asked
whether `20  ryan` was `ryan`, and everything anybody said in a room came back
down the channel and printed underneath itself. It worked in commons alone,
because there the address is absent and the two strings were accidentally equal
— and commons is the room every signup test uses, which is why it survived.

The fix worth copying is the shape rather than the line: the address is its own
field on `Arrival`, so there is no parameter left that a rendered string can be
passed to. When an identity check and a display string are built from the same
value, separate them in the type.

**Erasure anonymises, so `on delete cascade` never fires.** `forget` renames the
profile to a tombstone and blanks the address; it does not delete the row,
because deleting it would take every reply other people wrote under that
person's posts. The consequence catches every table added afterwards: a new
table keyed on `profile_id` survives an erasure untouched unless `forget`
deletes from it by name. `notify_settings` was written without that and held a
preference, a last-sent timestamp and an unsubscribe token for somebody who had
asked to be gone. **Adding a table keyed on a profile means editing `forget`.**

**A column on `profiles` is public.** `grant select on public.profiles` is
table-wide and always has been, so anything added there is readable by anybody
holding the anon key — which ships in the browser bundle. That is right for a
name and wrong for a preference, a timestamp or a token, which is why the
notification settings are their own table with no grants and no policies,
reached only through `security definer` functions. Before adding a column to
`profiles`, ask whether you would publish it, because you are.

**Getting in and back in.** Four routes, and they are easy to confuse because
three of them mint magic links for different reasons.

| File | What it owns |
|---|---|
| `app/api/signup/route.ts` | §3.9 — makes the account, signs it in now, mails the key |
| `app/api/verify/resend/route.ts` | another key for **this** session, when the first expired |
| `app/api/login/route.ts` | a key for a name, for a browser with **no** session — the way back in |
| `app/api/login/code/route.ts` | the short version of the same key, typed rather than followed |
| `app/auth/callback/route.ts` | where a followed link lands |
| `app/api/logout/route.ts` | ending it on this device, `scope: 'local'` |
| `app/api/digest/route.ts` | the daily email, POST + shared secret, off when unconfigured |
| `app/unsubscribe/page.tsx` | stopping it with no session, from the link in the email |

`login` and `resend` are not variants of each other. `resend` reads the address
off `auth.getUser()`, so it cannot work without a session; `login` exists
precisely for the case where there is none, takes a public name, and is
therefore the one that needs two rate limits — one per caller, one per account
aimed at, so nobody can fill a stranger's inbox with keys.

**A key cannot sign you in in a browser it did not open, so it also comes as a
code.** This is the reason `/api/login/code` exists and the thing to understand
before touching any of it. A mail app opens links in a browser it owns, with
cookie storage of its own — so tapping the key from Gmail signs you in *inside
Gmail*, spends the single-use token doing it, and leaves the browser the person
was reading in a stranger. Opening the same link in Safari afterwards lands on
"that key had already been used", which is true and reads as nothing happening.
No wording fixes it; a cookie set in one browser is not readable in another.

So `generateLink` returns `email_otp` beside `hashed_token`, and it is sent too.
Typing it proves the same thing with no browser involved, and
`/api/login/code` verifies it through **`createRouteClient`** — the client that
writes the session cookie into the response — so the session lands in the
browser that asked. Verify it with the admin client and the whole feature is a
no-op that looks like it works.

Two rules that are not obvious and are load-bearing:

- **Wrong codes are counted per account, not only per caller.** Six digits is a
  million, which a script exhausts in minutes; a per-caller limit is defeated by
  rotating addresses, and names here are public so choosing a target is free.
  That is `login-code-to`, keyed on the profile id.
- **A wrong code, a closed account and a name nobody has all get the same
  sentence.** `/api/login` can say "no one here is called ren", because a name
  is public. This cannot: a different refusal for a real name tells a guesser
  the name is right and only the code is missing.

The code is deliberately **not** in the subject line, where it would be most
convenient. A subject shows on a locked phone, names here are public, and the
whole reason the code exists is that somebody is on a phone.

**React**, of which there is deliberately very little.

| File | What it owns |
|---|---|
| `components/Shell.tsx` | boot: picks fixtures or Supabase, builds the runner, arrives at the URL |
| `components/Terminal.tsx` | the prompt, the scrollback, history, the mobile viewport maths |
| `components/Palette.tsx` | the chip strip |
| `app/globals.css` | every token, every theme, and the whole layout |
| `app/manifest.ts`, `public/sw.js` | what a phone reads before offering to install |

**The database.** `supabase/migrations/*.sql` in filename order, then
`supabase/seed.sql`. `supabase/tests/schema.test.sql` runs against the real
migrations on a throwaway database.

`supabase/setup.sql` is **generated** — every migration and the seed, in one
transaction, for pasting into a SQL editor when there is no psql to hand.
Regenerate it with `scripts/db-bundle.sh` after adding a migration;
`lib/data/bundle.test.ts` fails if you forget, which is the only thing standing
between a new project and last month's schema. `scripts/db-move.sql` is for
carrying an existing project's contents to a different Supabase account.

**Seeding a new room means two files, and forgetting the second is invisible.**
`supabase/seed.sql` warms it on a real project and `lib/shell/fixtures.ts` warms
it in the demo. crypto, movies and feedback got the fixture and not the seed, so
the demo showed three lively rooms and every real deployment came up with three
dead ones — for a fortnight, past every suite, because everything that reads a
room reads the fixtures. §5 is the whole reason this matters: "an empty room is
worse than no room." The guard is in `schema.test.sql` now and it names the
offender.

---

## Add a command

Everything about a verb is one entry in `COMMANDS` in `lib/commands/registry.ts`.
The palette, `help`, `what`, and the "did you mean" pool are all derived from it,
so there is nothing else to register.

```ts
{
  verb: 'listen',                    // §3.5 — an English verb, not a Unix one
  aliases: ['hear', 'tune'],         // Unix names go here, and are never announced
  contexts: ['room', 'post'],        // where it means anything
  gloss: (c) => 'what is playing',   // `verb — gloss`, per place you stand
  detail: () => 'plain english, for `what listen`.',
  insert: () => 'listen ',           // trailing space when an argument follows
  wrongContext: (_c, hint) => `you have to be in a room first. try: go ${hint}`,
  async run({ arg, location, context, env, hint, session }) {
    return { lines: [{ text: '…' }] }
  },
}
```

Then, if it should be in the palette, add the verb to `CHIP_SETS` in the same
file — and to `OWN_WALL_CHIPS` if it belongs on your own page.

**What will bite you:**

- **No dash inside a `gloss`.** `help` renders `verb — gloss`, and a second dash
  turns the line into a puzzle.
- **Six chips maximum per context, and `say` and `help` come first.** Both are
  asserted. The palette is a horizontal scroller at 380px; roughly one chip fits.
  Third place is off the right edge of the screen with nothing to say it was
  there — which is exactly how the primary action shipped invisible once.
- **`wrongContext` must name the fix, never report a failure** (§3.7). Use the
  `hint()` argument so the room you name is one that exists.
- **`hint()` is a database round trip.** Call it only on the path that needs it.
  It is a function rather than a value because making it eager broke `help` —
  the command a confused person reaches for — whenever the database blipped.
- **Every chip must be runnable where it is offered.** `profile.test.ts` walks
  every context × every chip and asserts the command is valid there and not
  hidden.
- **`hidden: true`** keeps it out of `help`, the palette and the suggestion pool,
  but `what <verb>` still explains it. That is §4.8's deal for the pipe, and how
  `doctor` stays out of a newcomer's way.
- **`pipeable: true`** is what opts a verb into `|` splitting. Without it a pipe
  character is just a character in your sentence, which is what keeps `say i
  like cats | dogs` from becoming a syntax error nobody asked for.
- **`hidden: true` is only safe when something else names the verb.** `resend`
  can hide because the message that needs it says "type resend". `login` cannot,
  because the person who needs it has no session, so no message has fired, and
  they are looking at exactly what a stranger sees. Ask who has to find this and
  what they are looking at when they need it.
- **The second `help` group prints in `ELSEWHERE` order, not registry order.**
  It used to follow the file, which put every newly added verb last by accident.
  If a verb belongs near the top of that list, put it near the top of the array.

## Add a room

**Anybody verified may make one, three a week** — `make garden what you are
growing`. §4.2 argued for a closed set and that is decided differently now; see
the README for why, and for what defends the lobby instead.

Still true, and still asserted: `anon` and `authenticated` hold `select` on
`rooms` and nothing else. No insert, no update, no delete. `create_room` is a
`security definer` function and is the only door, so every rule about who may
and how often is unroutable-around rather than a policy somebody has to get
right twice. Walls are the other narrow path: `create_post` makes a room only
when the slug starts with `~` **and** matches the caller's own name.

**A room made from inside another room records where it was made** — that is
`rooms.from_room`, set by `create_room`'s third argument, and it is a label for
discovery and nothing else. No address contains it (`bebop`, never
`music/bebop`) and no permission reads it. The parent lists its children at the
bottom of the room listing via `rooms_from()`, liveliest first, and a child
stays off the lobby while its parent is alive (`room_is_alive()`, used by both
`room_overview` and `find_rooms`); when the parent fades or is hidden the child
comes back, or a lively room would be on no list at all. Nesting was asked for and argued down: an address
that grows a segment per level stops being typable on a phone, `go` would have
to mean two things, and a tree of near-empty rooms is §5's "an empty room is
worse than no room" once per level.

The claim is checked in `create_room` rather than trusted, because `p_from`
comes from a browser: a parent that does not exist, is a wall, or is the room
being made is dropped — **and the room is still made**. Refusing there would
lose somebody's sentence over a label they never asked for.

**Alerts never carry words, and nothing sends them but the database's say-so.**
They say who answered and where. `claim_pushes` returns names and the thread but
no text, so the sender has no words to leak, and it marks before it sends so two kicks cannot double up. The kick
route is public on purpose: it decides nothing. The trigger that calls it must
never be able to stop a reply. The browser's permission question is asked
before anything is awaited, or Safari refuses to show it, and
`lib/pwa/push.test.ts` fails if an await creeps in front of it.

**Updates from the team are opt-in, and only `yes` is consent.** Signup asks
once, as an offer that does not hold the prompt: y or yes records it with when
and how, anything else records nothing. `news_settings` refuses a yes without
that record, and it is a separate table with a separate token from the daily
email's, so turning one off can never turn off, or on, the other. Anything that
sends updates reads `news_recipients()` and nothing else.

**The site is typd, at typd.run; the code is still called thewall.** What a
person sees says typd, and `lib/brand/rebrand.test.ts` fails if a user-facing
string says thewall again. What browsers and the database already hold under the
old name stays: the localStorage keys (renaming them would lose everybody's
theme and hints), the notification tag, `CONTACT` until hello@typd.run receives
mail, env and repo names. The old domain redirects in `netlify.toml`, keeping
path and query, and must never match on the query.

**New code has to run on the database as it was.** The site deploys when main
moves and migrations are applied separately, sometimes days later. So a new
argument to an existing function is sent only by the feature that needs it, a
new column in a result is optional on the way in, and the feature itself says
it isn't switched on. `lib/data/old-database.test.ts` runs the app against a
stand-in for the older schema; add to it when you add a migration the app reads.

**Adding a route to `app/` means adding a row to `reserved_slugs`.** Every entry
there is a real path. A room called `terms` would be shadowed by `/terms`
forever — `go terms` would work, `typd.run/terms` would not, and §3.4
would be quietly false for exactly one room.

For the operator there are still two ways, and they answer different questions.

### On a live project, now

```bash
DATABASE_URL='postgresql://postgres:...@db.<ref>.supabase.co:5432/postgres' \
  ./scripts/moderate.sh new-room garden 'what you are growing'
```

It goes to the end of the lobby — the last position is the only one that is
right by default, since inserting into the middle silently demotes something
else. Then put something in it, in the same breath:

```bash
./scripts/moderate.sh post-as garden ren 'four tomato plants and a lot of optimism'
```

§5 is not being decorative about this: *"an empty room is worse than no room.
The demo cannot launch to a ghost town."* A room created and left empty reads as
a dead site rather than a new topic, and the person who has to fix that within
the hour is you. `post-as` writes under a real name, which is the one lever in
`moderate.sh` that puts words in somebody's mouth — use your own account, or one
of the `.invalid` seed accounts. It is undone with `hide <room> <number>`.

This room exists **only in that database.** The demo, the e2e suite and the next
project you deploy will not have it.

### In the codebase, so every deployment has it

1. `supabase/seed.sql` — the `rooms` insert, **and** the `sort_order` update
   below it. `on conflict do nothing` skips a room that already exists, so a
   project seeded earlier would keep the old ordering and end up with two rooms
   tied. The explicit update is what stops that.
2. `lib/shell/fixtures.ts` — the same room with the same content, so
   `npm run dev:demo` and the e2e suite show what the site shows.

Doing both is normal: `moderate.sh` opens it tonight, the seed edit means it is
still there after the next `db-deploy.sh` on a fresh project.

### What will bite you

- **A slug is 2–24 characters of `a-z`, `0-9` and `-`**, and it cannot start with
  `~` — that spelling is reserved for walls. Both are check constraints; the
  script refuses them in a sentence first.
- **`sort_order` decides the lobby, and ties are undefined.** Two rooms with the
  same number order arbitrarily and differently per query.
- **An address is never reused** (§3.4). A post that fails to insert after the
  room counter has been bumped leaves a permanent hole in that room's numbering,
  which is why `post-as` checks the name exists before it touches the allocator
  and does the bump and the insert in one statement.
- **`new-room` is not `open`.** `open` un-hides a room `close` hid; `new-room`
  makes one that never existed.

## Add a migration

1. Write `supabase/migrations/<timestamp>_<name>.sql`.
2. **Add a probe line to `scripts/migrations.sh`** — one object that only this
   migration creates. `db-deploy.sh` fails loudly if you forget, rather than
   skipping your migration forever. A hosted project does not get its migrations
   from a CLI; they are pasted in by hand, one at a time, so "some of them" is
   the normal state and the probe is how anything knows.
3. **Add a probe to `diagnose()` in `lib/data/supabaseEnv.ts`**, so `doctor`
   names your migration when it is missing. Probe a *column*, never a function —
   `mark_verified` used to be callable from the browser, and asking whether it
   existed would have marked you verified. It is service-role-only now, so that
   particular gun is unloaded, but the rule is about the next function.
4. **Grant what your new object needs, explicitly.** Nothing in `public` is
   readable by the browser unless a migration says so:
   `20260812020000_grants_are_a_denylist.sql` turns off the default privileges a
   Supabase project ships with, so a new table arrives with no grants at all.
   This is the safe direction — forgetting to grant gives you a visibly broken
   feature, where forgetting to revoke used to give you a silently open table —
   but it does mean a `create table` alone will not work.
5. Write assertions in `supabase/tests/schema.test.sql`, then `npm run test:db`.

Deploy with `./scripts/db-deploy.sh`, never `supabase db push` — the latter
applies migrations and stops, leaving a schema with no rooms in it.

**The plpgsql trap that already cost a real bug:** a `STABLE` function sees the
snapshot from the start of the *statement*, so
`select create_post(...) from generate_series(1,25)` passed a one-per-account
gate twenty-five times. If a function reads a row it is about to change the
answer for, it is `VOLATILE`.

## Add something to the Env

`Env` in `lib/shell/env.ts` is the only thing command handlers may talk to.
Adding a method means implementing it **twice** — `fixtureEnv` in the same file,
and `supabaseEnv` in `lib/data/supabaseEnv.ts` — and the fixture is not a stub:
the e2e suite runs entirely against it, so a fixture that lies produces a green
suite over a broken site.

Identity does not go here. `Session` owns it.

## Add a hint, or stop one being one

`Line.hint` marks a line, `hints off` drops it, and `lib/shell/hints.ts` holds
the rule — which is the only part that needs thinking about:

> **A hint teaches a command you could type next, and nothing else.**

Two kinds of line may never carry it. Anything **reporting content you cannot
see** — `older — the page before this one`, `4 more rooms`, `these are the
newest 100` — reads like an instruction and is not one: it is the site
admitting it is showing a slice, and silencing those brings back the silent
truncation each was written to end. And **an error is never a hint**: it is the
answer to something somebody just did, and §3.7 spends its whole budget making
errors teach.

The filter runs in `Terminal`'s `append`, where lines enter the scrollback, so
it catches the boot lines and live arrivals too and no renderer learns the
setting exists. Confirmations of `hints off` must not be hints themselves, or
the command answers with silence and reads as a typo.

Stored per browser in `localStorage`, like the theme, for the same reason: a
preference about this screen rather than a fact about the person, so it needs
no account, no column and no round trip — and a guest can have one.

## Add a theme

An entry in `THEMES` in `lib/shell/themes.ts`, and the matching
`:root[data-theme='...']` block in `app/globals.css`. `themes.test.ts` asserts
the contrast ratio of every token in every theme, so a new palette cannot ship
illegible and none can regress quietly. That test exists because the warm
`faint` was 3.14:1 and the chip gloss 2.95:1 — and the gloss is the exact text
§3.6 says makes this legible to someone who has never opened a terminal.

## Replace the front-door share card

`app/opengraph-image.png`, with `app/opengraph-image.alt.txt` beside it. Next's
file convention does the rest: that image becomes `og:image` for `/` and every
page under it without a card of its own, and the `.txt` becomes `og:image:alt`.
Rooms and posts are unaffected — they have their own generated cards, and those
should stay generated, because a link to `music/12` previewing the actual
conversation is the whole §3.11 argument for clicking it.

Four things, in order, and `lib/brand/og.test.ts` checks all of them:

1. **1200×630.** Not "about that" — it is what every scraper crops to, and
   anything else gets centre-cropped, which takes one edge off each side.
2. **Under 300 KB.** The chat apps give up on large images, silently: the
   preview simply does not appear. A 1200×630 PNG at `quality: 90` through
   `sharp` lands around 130 KB with no visible banding on a dark gradient.
   `sharp` is already a dependency — Next pulls it in.
3. **No trailing newline in the alt file.** Next reads it raw and does not trim,
   so one lands inside the HTML attribute.
4. **Nothing else named `opengraph-image.*` in `app/`.** A leftover generator
   beside the image is a coin toss over which one ships.

What you are accepting by using an image at all: it does not follow the palette,
the prompt or the chips when those change, and no test can tell that it has gone
stale. It is a poster. Look at it whenever the interface changes shape.

---

## The invariants

Break one of these and something is wrong that no type checker will mention.

**One address, one context.** `{room: '~marisol'}` and `{person: 'marisol'}`
would print the same prompt and the same URL — and `/~marisol` parses back to
the person, so a reload would flip you between them. Anything that produces a
`Location` must produce the one the path parses to. `locationToPath` and
`pathToLocation` are the arbiter; `types.test.ts` round-trips them.

**The address is the database's to allocate, never the client's** (§3.4).
Posting goes through `create_post()`, which bumps the room counter and inserts
in one transaction. Numbers are never reused, and eight concurrent writers
produce zero collisions — there is an assertion that proves it.

**Grants are column-scoped, not table-wide.** A row policy constrains *whose row
it is*; it says nothing about *what may change in it*. Table-wide `UPDATE` plus
a row policy is how anyone could set their own `verified_at` from the browser
console with the anon key that ships in the bundle. Every new column that means
something needs its own negative assertion, aimed at the user's **own** row.

**Nothing typed is ever lost** (§3.9), and "put the words back" is not the same
as honouring it. If a write can fail, the handler returns `retry` — and what
goes back in the prompt has to be **a line that runs**, because the prompt runs
what is in it and pressing Enter is the only thing anybody does next. Handlers
return their argument, so `run.ts` puts the verb back on the front; the held
sentence builds its own line in `retryLine`, aim included, since a reply aimed
at `music/12` from another room would otherwise come back as words that land
somewhere else entirely.

For a year this looked correct and was not: `say four pounds of tomatoes`
failing put `four pounds of tomatoes` in the box, and Enter answered
`i don't know "four"`. There is a test file for exactly one property — take
whatever comes back, type it, and check the thing sends.

A **draft never comes back through the prompt at all**. The prompt is a
single-line `<input>` and assigning a value with newlines strips them, so a
failed `write` would return with every paragraph break gone — the one thing that
mode exists to make possible. It stays a draft instead, and a second dot tries
again.

Clearing the input before the await is how a network blip used to eat somebody's
paragraph.

**Ask for an account only when the account would help.** `say` on somebody
else's wall is refused *before* the signup ask, because a page only exists for
somebody who exists — asking would collect a name in exchange for a sentence the
wall then refuses. The rule generalises: never ask for identity in front of a
refusal that identity would not lift.

**Errors teach** (§3.7). Name the fix, name a real one, and never say "invalid
syntax". If an error names an address, resolve one that exists rather than
inventing a number.

**An error's suggested fix has to be one the site will accept.** Stronger than
the rule above, learned the expensive way, and then broken again one commit
after being written down here — the message added to close the loop below said
"if it's taken by you, type login ryan", and mid-signup everything typed is an
answer, so `login ryan` went to the name check, failed for containing a space,
and offered `login_ryan`. Typing what the screen says has to work. Where an
instruction is printed inside a question, the question has to honour it: see the
`login <name>` escape beside `cancel` in `answer()`. Every individual message in the
loop below was true, helpful in tone, and named a next step:

```
resend  → "this browser isn't signed in. say something and i'll ask for your
           address again — if the name is already yours, use the same one."
say     → "what should i call you?"
ryan    → "ryan is taken. ryan2, ryan_ are free."
```

Followed end to end, that walked a returning person into a **second account**,
and the first name's history stayed on the name they had abandoned. Nothing was
wrong at any single step; the advice was wrong as a path. When you write an
error that says "try X", type X into the thing and see what it answers.

**Every contribution answers with exactly one line, and that line is the thing's
own header.** A room post gives `music/5  ryan, just now`, a wall post gives
`~name/7`, a reply gives its number within the post — plus the post's address in
front when it was aimed from somewhere else — and commons gives the one
surviving word, `said.`, in `accent`, because it is the only place with no
address to give. The headers are `dim`, which is what the room prints headers
in: the point is that what you just wrote looks the same the moment you write it
as it will when you read it back.

Two things this went through, both worth not repeating. It printed `said.`
everywhere, which is a delivery receipt under every sentence. Then it printed
nothing at all where there was no address — and "instead of just LOOKING like
it's sent" is what nothing reads as, because `live.ts` drops your own words from
the channel so the screen does not otherwise change. And the tone was `dim`:
both tones clear 4.5:1, so it was never legibility, it was hierarchy. `dim` is
what this interface uses for things you skim past, so the one line saying "that
happened" was in the skim-past colour.

**The daily email is on by default, and "off" is a stored fact rather than the
absence of one.** That distinction is the whole safety of the default flip, and
it is easy to destroy by accident. `set_notify(false)` and `unsubscribe` both
write a row saying `false`; neither deletes. So a profile with no row has never
chosen, and only that becomes on — via a trigger on `profiles` and a one-time
backfill. Implement "off" as a delete and both of those would silently re-enable
everybody who had opted out. There is a database assertion for exactly this.

The gate that makes it defensible is `pending_digests`'s `verified_at is not
null`, not the setting: being on and unverified is a normal state, and it sends
nothing. That is what stops a stranger whose address somebody typed into a
signup box from being emailed. Break it and the default becomes indefensible.

**"Is there anything waiting" and "is there anything new" are different
questions.** The daily digest gated on the first and had to gate on the second:
somebody who is emailed and never reads their mail still has the same pile
tomorrow, so the first version sent the identical email every day for as long as
it sat there — the exact daily nag the feature is written not to be, and a
contradiction of the sentence `notify` itself prints. It sends on *new since the
last email* and reports *everything unread*, so the number still matches the
badge. Three attempts at the test for this passed against the broken function,
because everybody in the seed has replies at assorted recent ages; it needed its
own person with every timestamp controlled.

**`write` exists because the prompt is a single-line `<input>`, not because of
a length cap.** The cap was already thousands of characters; there was no way to
type a line break, and pasting one in flattens it. A compose mode takes lines
until a line with just a dot — the `mail(1)` convention, and the only line it
could be, since a blank line has to stay meaningful because a blank line is what
a paragraph break *is*.

Three things that are load-bearing. In compose mode the raw line is used, before
the trim and before the generic escapes: `login ryan` is a plausible sentence
mid-paragraph, and treating it as a command would discard everything written so
far. The length is checked **per line**, not at the commit, because by the time
the database refuses it the draft is gone and so is the writing. And the empty
Enter is only meaningful here — `Terminal.submit` returned early on it, which
swallowed paragraph breaks silently; found by walking the flow, not by a test.

It is deliberately **not a second kind of post**. The idea that started it had a
subject field and a 280-character floor to qualify; the floor was dropped
because all twenty-one posts the site ships as its own example of good content
are under it, the longest by half. The subject came free instead: a listing
previews the *first line* rather than the first 56 characters, so a short
opening line and an argument underneath is a subject and a body with nothing
added to the schema. That change is also required — a newline inside a
one-`Line` preview really does break the line, and a lobby of them comes apart.

**The body limit is one number in five places, and a test reads the migration.**
Migration, `Session.LIMIT`, `friendly()`, the prompt's `maxLength` and `what
write`. A limit that disagrees with the one enforcing it is how a long piece of
writing gets accepted by the prompt and refused by the server — §3.9's one
promise, broken at its most expensive moment.

**`help`'s first group is ten lines, so a new row means dropping one on
purpose.** `write` earned one; `older` gave one up, because a room with more
than a page prints the offer at the top of its own listing every time it is
looked at, and a permanent row for a paging control is the redundancy. The first
attempt instead folded `write` into `say`'s gloss — and the mobile gate caught
it, because **a chip's label is its gloss**: the longer sentence pushed the
primary action off the right edge of a 380px strip, which §8 makes the kill
condition. Lengthening a gloss is a layout change.

**A reply has a number within its post, and a pointer at the one it answers.**
§4.3 gave replies no address, which is exactly why there was nothing to answer —
"I want to be able to reply to replies". That half is reversed; the half about
nesting is not. `music/12` still addresses the whole conversation, no URL grows
a segment, and `to_reply_no` is a label for reading rather than a parent in a
tree: the listing stays flat and in time order with `→ 2` on the header. §3.2
caps depth at two steps, and a fourth level on a 380px screen leaves the words
about two characters wide.

The allocator is a **trigger on `replies`**, not a line inside `create_reply`.
The first attempt put it in the function, which meant `seed.sql` and fifteen
inserts in the schema tests each had to compute a number or fall foul of the
not-null — fifteen places that can forget an invariant. On the table, an address
is a property of the row and nothing that writes a reply needs to know reply
numbers exist. The direct insert grant is gone, because a number has to be
allocated somewhere two people cannot race for it.

Only `reply` reads a leading number. `say 2 hello` posts the words "2 hello",
and it has to: a verb that sometimes swallows its first word is one nobody can
predict. The number also travels in `Held`, or answering somebody would quietly
become answering the post the moment a new person finished signing up.

**`reply` takes an aim, and it is `go`'s grammar, not a new one.** A bare number
is the numbered thing where you are standing — inside a post that is a reply,
in a room it is a post, on somebody's page it is a post on their wall — and
`room/12` is a whole address that works from anywhere, which is the form `find`,
`mail` and a profile already print. Asked for as `reply/5`, which is the one
spelling it cannot have: `music/12` already means "post 12 in music", so a slash
there would make the site's single address separator mean two different things
depending on the word in front of it. Typed anyway, it is answered with the same
line and a space in it, because the verb and the number were both right.

Two things hold this up, and both are load-bearing:

- **Nothing is written until the post named is known to exist.** `nothingAt()`
  runs before any write and before any signup ask. Skip it and a mistyped number
  either dies at the database with the sentence gone, or — worse — collects a
  name and an email address first and *then* dies, which is §3.9's promise
  turned into a trap.
- **The confirmation names the address when, and only when, you were not
  standing there.** `Session.write`'s `elsewhere` decides it, and `Held` carries
  it across signup. Inside the post the address is in the prompt one line below,
  so repeating it is the receipt line this codebase keeps deleting; from
  outside, it is the only place the address is ever said.

**The address at the head of a line is a button, and it inserts rather than
runs.** `post_no` is allocated per room and never reused, so a room busy for a
year hands out five-digit addresses, and answering one means thumbing a number
already on the screen. Reply numbers are per *post* and stay small; they get the
same treatment anyway, because one rule over every address is a rule and two
would be a thing to remember.

`Line.tap` is `{token, insert}`; `Scrollback` draws `token` as a button and
`text.slice(token.length)` after it, so **`token` must be a prefix of `text`** or
the line silently renders with characters missing. `render.ts`'s `saidBy` is the
one place that builds this shape, and `tap.test.ts` walks every line every
renderer produces to check both halves — the prefix rule, and that what it
inserts parses to a real command.

Three things it must not become:

- **It must never run.** That is §3.6's contract for the palette and it is the
  whole difference between an interface people graduate to typing and buttons in
  a terminal costume (§9). It would also post an empty reply.
- **It must not move the column.** The horizontal padding that makes a 9-pixel
  digit a 24-pixel target is cancelled by an equal negative margin, and the
  vertical padding is on an inline box, which does not affect the line at all.
  There is an e2e assertion measuring the drift of the text against its own
  line, because nothing else in the suite looks at pixels.
- **It must not overwrite what is in the prompt.** You read a post, start typing
  your answer, and *then* tap the thing you are answering — that order is the
  common one, and `setInput(text)` destroys the sentence. The aim goes in front
  of whatever is there instead, which is both safe and what you meant. This is
  why the scrollback has its own `aim` rather than sharing the palette's
  `insert`; the chips still replace, which is a live question rather than a
  settled one.
- **It must do nothing while a longer post is being written.** In that mode
  every line typed is prose, so an insert is not a command — it is a line of
  somebody's post, and tapping put the literal words "reply 8431" into the
  middle of a paragraph with only the line count to show for it.
- **It must not become a tab stop.** The scrollback is one focusable region on
  purpose (WCAG 2.1.1); sixty buttons in a room listing would put sixty stops
  between it and the prompt. `tabIndex={-1}` is defensible *only* because
  everything the button does, typing also does — it is a shortcut, never the
  only path. Add one that is the only path and it has to be focusable.

`reply` is listed in commons now, which reverses an entry that used to be here.
The old reasoning — a verb that can never work where it is listed is the same
defect as a chip that always fails — was right about the verb it described.
Naming a post changed the verb: the reply is not going *in* commons, it is going
to music. What would have been wrong is keeping it off the list and answering
`reply music/12 thanks` with "commons doesn't keep replies", which is a true
sentence about a different question.

**The feed does not page, and now says so.** `wall_feed` takes the newest 40 and
`renderFeed` said nothing, so a busy feed ended on a blank line — the same
silent cap the room listing was fixed for. It names a wall rather than an
`older` command, because the feed crosses every wall at once and "the page
before this one" is not a thing it has; naming a command that does not exist is
worse than the silence.

**The lobby fetches a page and counts the rest, and the two numbers are not the
same.** `listRooms` returns `{ rooms, total }` because it used to select every
listable room: measured on a database with 310 in it, 65 KB of JSON on every
boot to draw twelve lines. `total` comes from PostgREST's exact count in the
same request, so "294 more rooms" stays true — deriving it from the array would
report the size of the page, which is the trap the room listing already fell
into once.

**Made rooms get a budget, not a remainder.** The rule was "twelve rooms,
curated first, made ones fill what is left", written when six rooms were
curated. Five more were added since, one at a time, each fine on its own —
curated reached ten and made rooms were down to **two slots**, permanently, on a
site with three hundred of them. Nothing failed: the only assertion was about
the *total*, so it kept passing while the split rotted. `MADE_SLOTS` is theirs
now, and adding an eleventh curated room costs a line of length instead.

**The permanent rooms are named, never inferred from `created_by`.** A room
that is not `curated` drops off the lobby after fourteen days with nothing said
in it — that is §4.2 working, and it is not a deletion: `go <name>` still opens
it. Which rooms are exempt used to be worked out with `where created_by is
null`, reading "nobody is recorded as having made this" as "the seed inserted
it". That is wrong for a permanent *name* that exists because somebody typed
`make builders` — the row is outside every repair, never becomes furniture, and
quietly leaves the front page. Reported exactly that way, on a project that had
applied every migration including the one written to prevent it.

`20260907000000_furniture_is_named.sql` lists the ten slugs instead.
`lib/data/furniture.test.ts` keeps the list and the seed in step, and fails if
anybody replaces it with the inferred predicate again.

Note where that guard is **not**: `npm run test:db` builds a fresh database,
migrations then seed, and the seed's own blanket repair runs last — so every
seeded room comes out curated there whatever the migrations did, and the broken
state cannot be constructed. Three database assertions were written first, all
passed, and none of them failed when the repair they were guarding was deleted.
`scripts/lobby-check.sql` is the tool for a live project; its `made_by_hand`
column is the one that tells the two causes apart.

**`curated` decides which rooms are kept, never how they are printed.** The
lobby used to show the curated rooms, then a heading reading "and rooms people
made", then the rest — reported as "I don't like how it's saying 'and rooms
people made', treating those differently than the original rooms", which was
right twice over: the heading labelled them, and printing curated ones first
meant a room somebody opened could not appear above a seeded one however busy
it got. `renderRoomList` now sorts everything it shows into one list by last
activity, oldest first like every other listing here. The two-tier order
survives in `listRooms` — in both `supabaseEnv` and the fixture — and that is
deliberate: it decides which rooms make the page, so curated ones are never the
ones dropped. Nothing about it reaches the screen. If you find yourself
grouping by `curated` in a renderer, that is the thing that was removed.

**An `or` in a lateral join costs the index.** `room_overview` found each room's
newest post with `(feed case) or (ordinary case)`, and `p.room_slug = r.slug`
inside an `or` cannot use `posts_room_recent` — so the lobby sequentially
scanned every post on the site, once per room. 1112 ms at 310 rooms, 5.9 ms
with the two cases split into two guarded laterals. The answer never changed,
which is why nothing caught it: correct, and quadratic. Put the guard *inside*
the subquery, not in the `ON` clause, or the lateral runs and is discarded.

**The echo recedes, except the part a person wrote.** Every command echo is
dimmed so the answer stands out, and that is right for the twenty-three verbs
whose argument is an instruction — type `go music` and the answer is the point.
`say` and `reply` are the two where the argument is not an instruction but the
product, and dimming them the same way rendered somebody's own sentence at
9.1:1 against the ground while the same words, read back in the room a moment
later, were 14.0:1. The interface was using its own brightness hierarchy to rank
a contribution below the reading of it. Reported exactly that way: "from your
view it doesn't look like a typical sent message… the font isn't white."

`Line.prefix` is the whole mechanism and exists for this one line: what the
shell put there recedes, what a person typed does not, and it stays one line in
the order it was typed. Splitting a contribution across two lines makes this a
chat client; re-printing the words underneath shows them twice, which was a
separate complaint about a separate bug. The verbs opt in with `contributes`,
and a test asserts that set is exactly `say` and `reply` **by name** — a count
would go on passing while the membership changed, and an instruction lit up like
a sentence is the failure.

**A contribution answers with the post's header, not a receipt.** `music/42` is
a filing reference; everywhere else on the site a thing somebody said is headed
`address  author, when`. Printing half that grammar meant your post had two
appearances — a reference when you wrote it, a post when you read it back. The
header is dim, which *reverts* the deliberate accent-not-dim change above it:
that change was right when the echo was dimmed whole, because the address was
then the only bright thing saying "that happened". The sentence carries that
now.

**Success prints a value, or it prints nothing. Never a status word.** `cp`
says nothing when it works, and a prompt that answers `said.` under every
sentence is a chat client with delivery receipts wearing a terminal's clothes.
What a successful `say` prints is the *address* — `music/7` — because that is
the one fact about the post which is not already on the screen; your own words
are on the echo line directly above it. Where there is no address there is no
output: a reply has none (§4.3) and neither does commons (§3.10).

Two things make this safe, and both are load-bearing:

- `lib/data/live.ts` deliberately drops your own posts from the realtime
  channel, so nothing arrives to show you. Silence works because the echo line
  is the receipt — not because the room visibly changed. If own-post
  suppression ever goes, revisit this.
- **Any line that introduces the output has to read as finished without it.**
  "now — the thing you were trying to say." was a heading for a confirmation;
  the moment the confirmation stopped printing, commons and replies ended on a
  promise followed by blank, which is worse than the receipt it replaced. It
  now reads "and the thing you were trying to say is up." Fixture tests cannot
  see this — the lines were all individually correct. It was found by
  screenshotting the three cases at 380×740 and looking at them.

**A fixture may be small. It may not be a different shape.** `fixtureEnv.getRoom`
returned every post a room had while `supabaseEnv` capped it, so a 500-post room
came back with 500 posts in every suite and 60 on the real site. Truncation
therefore did not exist anywhere a test could see it, which is how a room
silently showing a slice — no notice, no way back — survived to be found by
hand. Both Envs now page against the exported `ROOM_PAGE`, and
`lib/commands/older.test.ts` opens by asserting they agree. This is the third
time this session that a fixture disagreeing with the database produced a green
suite over broken behaviour; when you add an Env method, write the fixture and
the real one in the same sitting and pin them together.

**"I asked for N and got N" does not mean there are more.** It is the same
answer for "exactly N" and "ten thousand". Fetch `N + 1`, show `N`, and report
whether the extra arrived — `Room.more` is that, and without it a room holding
exactly one page would advertise an `older` that finds nothing.

**Don't let a render loop make a product decision.** A room showed 30 posts
because `MAX_LINES` was 600, and `MAX_LINES` was 600 because `input` is state on
`Terminal`, so every keystroke re-rendered every line — measured at ~0.007ms per
line per keystroke, a few ms on desktop and several times that on a phone. The
number nobody could justify was the render loop's, not the product's. The
scrollback is memoised now, the cap is 1500, and the page size is set by what is
useful. When a constant looks arbitrary, find out what is actually holding it
down before arguing about the value.

**Time runs down the screen, once.** `Terminal` sets `scrollTop = scrollHeight`
after every command, so the view lands on the **last line printed**, not the
first. Anything time-ordered must therefore print oldest-first, or the screen
fills with the oldest items and the newest scroll away above — which is the
opposite of what `order by created_at desc limit 30` was asking for. Fetch
newest-first, print oldest-first: `oldestFirst()` in `lib/shell/render.ts`, and
`lib/shell/order.test.ts` pins all five surfaces. This was wrong in five places
at once for the whole of the project's life, because every renderer was checked
for *what* it printed and none for the order.

**Mobile is the kill condition** (§8). Every e2e test runs at 380×740 and there
is no desktop project. Measure what a thumb can reach — `.tap()` scrolls an
element into view first, which is how an off-screen chip passed a green suite.

**Lineage is written once and there is no undo, which is why `make` asks.**
`create_room` sets `from_room` at insert and nothing anywhere can change it
afterwards — no update grant on the column, no function, no command. So a room
made while somebody had forgotten which room they were standing in puts a line
at the bottom of a room that is not theirs, for good, where everyone who visits
sees it. Reported exactly that way: "imagine being in kitchen and making a room
for a board game and now you go into kitchen and that's one of the rooms you
see. and there's no way to move or undo it."

`make` therefore asks before attaching, and only when there is something to
attach to — from the lobby, a wall or the feed there is no parent and no
question. Two things about the question are load-bearing:

- **`n` makes the room anyway, without the line.** Cancelling looks like the
  obvious answer and is the wrong one: the room is wanted, the attachment is
  the accident, and a confirm that throws the typing away trains people to hit
  `y` to get past it.
- **Anything that is not yes or no asks again.** Both answers are permanent, so
  there is no safe side to guess toward.

If an undo ever lands, this question can go — but note it needs an answer to
"who may detach", and §4.2's "a room has no owner" means that answer is not
obvious.

**The live channel has no replay, so reconnecting is not catching up.**
`postgres_changes` is a feed, not a queue: nothing said while the socket was
down is held anywhere for later. That matters most on a phone, where the system
suspends a backgrounded page and kills the socket every single time the app
leaves the screen — reported as a room that stopped moving until "i had to
leave and go back in", which worked because walking out and back re-reads the
room. So `lib/data/live.ts` keeps a watermark and asks the database directly
for anything newer whenever it comes back. Three things about it are
load-bearing:

- **The watermark is a database timestamp, never `Date.now()`.** A phone clock
  a few seconds off would otherwise reprint what you have already read, or skip
  what you have not.
- **Returning to the screen is two cases, not one.** A computer tab switch
  usually leaves the socket joined and needs only the missed messages; a phone
  return finds it closed and needs the channel rebuilt *and* the messages.
  Doing only the second is churn; doing only the first leaves you deaf from
  then on, and both versions look identical in a test that checks the missed
  message arrived.
- **Every status other than `SUBSCRIBED` is a retry.** They were all ignored,
  so a channel that errored stayed dead for as long as the room stayed open,
  with a prompt that kept working and a room that never moved again.
- **A row is claimed by id before its author is looked up, on both paths.**
  The catch-up fetched rows, looked up their names, and *then* moved the
  watermark — and that lookup is a real request whenever a name is not already
  cached. Anything starting inside it read a watermark that had not moved and
  fetched the same rows again, which is how a message arrived twice, one under
  the other, in a two-browser test. Switching windows fires `visibilitychange`
  every time, so that test runs catch-ups constantly. Both the live handler and
  the catch-up now claim ids up front; neither alone is sufficient, because the
  duplicate can come from live-then-catch-up as well as catch-up-then-catch-up.

Tests for any of this must hold a request open — `gate()` in `live.test.ts` —
and use an author id no other test has used. A fake that resolves in the same
tick has no inside for a race to happen in, and names are cached process-wide,
so reusing an id skips the lookup and closes the window by accident. The first
version of these tests did both and passed against the bug.

**Never send to an address that cannot receive.** RFC 2606 and RFC 6761 reserve
`.test`, `.example`, `.invalid`, `.localhost` and `example.com/net/org` so they
can never resolve, which is why `seed.sql` uses `@seed.invalid` — and why the
site was quietly willing to mail five accounts that will hard-bounce every time.
They are verified, their posts are in the lobby, and the digest is on by
default, so the first real answer to jameson put `jameson@seed.invalid` in front
of the sender. The cost is not that the seed accounts miss their mail; it is
that enough bounces throttle a sending domain and then nobody gets a sign-in
key. The rule lives twice on purpose: `lib/auth/deliverable.ts` guards a route
somebody types at, and `pending_digests` guards a cron job nobody is watching.

Its probe in `migrations.sh` looks for the words in `pg_get_functiondef`, and
passed against a first version whose regex was escaped wrong and matched
nothing. A probe answers "was this applied"; only a behavioural assertion
answers "does it work", and there is one in `schema.test.sql`.

**Test accounts need deliverable addresses.** Half the digest tests used
jameson, and jameson is one of the seeded five — so once the filter existed,
"is this person due an email" was permanently false for him. Worse was
`unproven@seed.invalid`, whose whole job is proving the *verified* gate works:
on a reserved TLD it would have been excluded by the address filter instead, and
passed with the gate deleted. Purpose-made people in that section use
`@deliverable.seed`, which is neither real nor reserved.

**Boot's requests overlap, and only one test can tell.** The reads on arrival
ran nose to tail — session, profile, room list, room, mail count — because that
is the order the lines were written in, not because they depended on each other.
Only one of those is a real dependency: the profile lookup needs the id the
session returns. Putting an `await` back would break no test, change no output
and print no warning; the screen would only be slower, and on a free-tier
project a continent away "only slower" is a prompt in three seconds instead of
half of one. `lib/shell/boot.test.ts` asserts how many requests are in flight at
once, which is the only shape of test that can see it. `startArrivalReads`
returns *promises*, not values, and that is the mechanism — a promise runs when
it is made, so the caller can go and check the session while these are in the
air.

It is called once, outside the fixtures/Supabase branch, for the same reason
everything else here is: a timing property that held on the real site and not in
the demo would be the fixture-is-a-different-shape trap again, and quieter than
the last one.

**A source-reading test must strip comments first.** Several guards here check
the shape of code rather than its behaviour, because the failure they catch is
invisible to anything that runs — a PostgREST embed, a redirect origin, a
caching service worker. Every one of those files explains the bug it used to
have, quoting the broken expression, and a raw text scan makes that explanation
fail the check for the thing it explains.

It has now happened four times, and the fourth is the one worth reading. The
rule had been applied to the TypeScript half of `lib/data/rpc.test.ts` and not
to the SQL half, so a `--` comment sitting inside a parameter list —

```sql
create or replace function public.create_room (
  p_slug  citext,
  p_gloss text,
  -- Where the person was standing.
  p_from  citext default null
)
```

— was split on the comma with the rest of that line and read as a parameter
called `--`. `p_from` vanished, the scanner fell back to the older
two-parameter signature, and the test reported a *correct* call site as wrong.
A comment near the thing you match is not an edge case; it is where the
reasoning lives in this codebase. Strip `/* */` and `//` on the TypeScript
side and `/* */` and `--` on the SQL side, before matching, in every scanner —
both halves, not the one that broke.

**`request.url` is not the address anybody typed.** Behind a proxy — Netlify,
here — a route handler sees an internal deploy URL. Reading the query string off
it is fine, since parameters survive the rewrite untouched; taking `.origin` and
redirecting somebody there is not, and that is how a magic link that said
`thewall.social` in the email landed on a `netlify.app` host nobody had
configured. Redirect with a **relative** `Location` and the question cannot
arise. If you ever do need an absolute one, `siteUrl(request)` in
`lib/auth/links.ts` resolves it against origins the platform vouches for.

**A redirect target that came from the query string is an open redirect until
you check it.** `new URL(next, origin)` returns `https://evil.example` for
`?next=https://evil.example`, and `//evil.example` is a URL wearing a path's
clothes. Both spellings, every time.

**A second foreign key to the same table breaks every PostgREST embed to it.**
`author:profiles(name)` resolves by looking for *the* foreign key between the
two tables. One key, one answer; two keys and PostgREST refuses the whole query
rather than guessing — so the symptom is not a missing field, it is no data at
all on every request that runs it. Adding `rooms.created_by` beside
`rooms.owner_id` did exactly that and took the site down. Nothing in any suite
could see it: e2e runs on fixtures, and `test:db` talks to Postgres directly and
never goes near PostgREST. `lib/data/embeds.test.ts` reads the query strings out
of the source and checks them against the migrations instead. When you add a
foreign key, name the constraint in every embed to that table:
`profiles!rooms_owner_id_fkey(name)`.

**Column-scope INSERT too, not just UPDATE.** A row policy answers "whose row
is it" and says nothing about which columns. That was fixed for UPDATE early and
left open on INSERT for months, where it was the same hole: the row's *first*
write is still a write. Before granting a browser INSERT on anything, ask which
columns it actually needs — and whether it needs the grant at all, since the
signup route uses the service role and did not need the one it had.

**A room that holds nothing renders as an empty one, on every surface you
forget.** `feed` has no posts of its own — it shows what is on the walls — so
anything that draws a room from `room.posts` draws it empty and says "nothing
here yet, say something and it will be the first thing", which is wrong twice
over. `go feed` was special-cased first and four other surfaces were not: the
URL (`arriveAt`), the lobby line (`room_overview` and `fixtureEnv.listRooms`),
the share card, and the count in `find --rooms`. When something is a view rather
than a container, walk all five.

**A count the site printed about itself may be rewritten. Nothing anybody said
ever is.** The scrollback is a transcript, with one exception: `3 replies — go 7`
is a number the site derived, and `reply 7 <something>` exists precisely so you
never leave the listing that line is in — so the listing going stale about the
thing you just did takes back most of what the feature bought. Reported that
way: "it works but it doesn't auto update the original post."

`Line.counts` marks the line and carries what it counts; a write that lands
returns `answered` and `Terminal` rewrites **every** printed copy, because a
room looked at twice has two and fixing one reads as a number that changes with
the scroll position. Every path that can write a reply sets `answered`,
including the held sentence, which lands two questions after it was typed —
a field only some of them set is a line that updates sometimes.

The boundary is the whole of it. Extend this to a post's body, or an author, or
anything a person typed, and the scrollback stops being a record of what
happened.

**The site speaks American, and the person writing it does not.** Reported as
"theme says 'change the colours', I'm in US not UK" — and it was seven strings,
not one: the theme gloss, "a fortnight of silence" in the rundown, "automated
defence" and a second fortnight in the terms, and three seeded posts carrying
"realised", "neighbours" and "rumour". Whoever writes the next line will write
it the same way, so `lib/guide/spelling.test.ts` reads what the site would
print and refuses the list.

Two exclusions, both deliberate. Comments are stripped first — the reasoning
around a line is not the line. And a string with no space in it is not a
sentence, which is what keeps `colour` alive as an **alias**: somebody who types
the British spelling should still be understood, they just should not be
answered in it.

Seed content counts. `supabase/seed.sql` and `lib/shell/fixtures.ts` carry the
same posts and both are scanned, and changing either means regenerating the
bundle — `./scripts/db-bundle.sh > supabase/setup.sql`, which writes to stdout,
so redirecting it is the whole of the command.

**A page-level `openGraph` replaces the layout's, image and all.** `/hello`
declared `openGraph` to give the landing page its own card title, and the built
HTML came back with **no `og:image` at all** — the file-convention image from
`app/opengraph-image.png` gone, and `og:type` and `og:site_name` with it.
Nothing warns, at build time or after; the only place to notice is somebody
else's timeline. So a page that sets `openGraph` restates the whole of it,
including `images`, and `e2e/landing.spec.ts` follows the URL and checks it is a
real image rather than a string that parses. This is the second time this tag
has disappeared silently — the first was a trailing newline in the `.alt.txt`.

**The page before the shell boots is the same room, or it reads as a glitch.**
Everything is fetched in the browser, so the server sends the room as markup and
`components/Shell.tsx` swaps it out once it has booted. Reported as a flash:
"it flashes this in the top left for a brief moment and then loads the page",
with a screenshot of a post whose body appeared twice.

Three things made it look like a different site, and all three were in
`components/Readable.tsx`. The heading was an 80-character excerpt of the body
and the paragraph under it was the whole body, so any post shorter than that
**printed twice** — most of commons, and duplicate content to a crawler for the
same reason. The posts ran newest-first while a room prints oldest-first, so the
order visibly flipped on boot. And every post was a link, including in commons,
which has no permanent addresses at all (§3.10) — the flash was handing out
doors that do not exist.

It mirrors `renderPosts` now: address and author on one line, body indented
under it, blank line between. The CSS is the scrollback's own values rather than
its own set, down to the two characters after an address. Underlines are the one
deliberate difference and are toned to `--rule`: the terminal has no links, but
this page is what a reader with no JavaScript keeps, and colour alone is not a
link affordance. `e2e/before-it-boots.spec.ts` runs with JavaScript switched off
— the only way to hold the page still long enough to assert anything — and
compares its order against the booted scrollback's.

**The demo answers you, and the answers are written rather than generated.**
Its last act used to be your own sentence landing in silence, which is the one
thing a social site cannot demonstrate that way. So once you have a name,
somebody from the fixtures replies a beat later, up to `DEMO_TURNS` times, and
then says out loud that the quiet is the demo rather than the site.

The lines live in `lib/marketing/landing.ts` and nothing reads what you typed —
they are short and non-committal precisely because they have to follow anything.
That is a constraint rather than a shortcut: sending a visitor's words to a
model would falsify the footnote under the demo ("nothing you type here is
saved or sent anywhere"), add a per-visitor cost to a public page with no
ceiling, and contradict the sentence the product is built on — everything here
is written by a person, to be read by a person. The footnote says the rooms and
the people in them are examples, which is what makes an example person answering
honest rather than a trick.

It writes through `answerAs`, so the reply is really in the room and `look`
shows it afterwards, and prints through `arrivalLines`, which is what the site
itself prints when somebody speaks while you are standing there. **A reply
printed at you rather than into the room would be an animation**, and the e2e
runs `look` afterwards for exactly that reason.

**A hairline marks where one command's answer stops.** Reported as "it can be
tough sometimes to see exactly what's all the new text and what was already
there." The obvious fix — scrolling your command to the top of the pane — is the
wrong one: lists print oldest-first so the newest thing lands by the prompt, and
anchoring to the echo would show the oldest end of a room and hide the part you
asked for. So the boundary is marked where it is rather than moved.

**One renderer for a line, and `components/Scrollback.tsx` is it.** The landing
page's demo drew its own, and every detail the copy did not have became a way
the demo was not the site: `Line.prefix` was ignored, so the echo of a
contribution rendered flat instead of a dim `guest:music$ say ` in front of a
bright sentence — the one piece of typography this product spends anything on.
Addresses were text rather than the buttons they are. Blank lines collapsed
instead of holding their height. Reported as "even something as simple as saying
something looks different here than the real site", which it was.

The cap and `append` live there too, because `hints off` is applied on the way
in and a second copy of that is a second place to forget it. `e2e/landing.spec.ts`
runs the same command in both and compares the HTML, so a new renderer fails
rather than merely looking slightly wrong.

**Sanitise the result, not the input.** `/auth/callback` took a `next` from the
query string and allowed it if it started with `/` and not with `//`.
`?next=/..//evil.example` passes both — and the URL parser then resolves the
`..` away and leaves a *pathname* of `//evil.example`, which a browser reads as
protocol-relative and follows off-site. Every failure path in that route
redirects too, so no valid token was needed: a crafted link was the whole
exploit, on the one route people reach by clicking something in an email.

`landingPath` in `lib/auth/links.ts` parses first and then asks what came out —
a different origin, or a pathname starting `//`, is not ours. **The test had a
copy of the guard** and tried four hostile inputs, all of them the ones somebody
writing that guard would think of, so the copy and the code agreed with each
other about a rule that was wrong. Both import the function now.

**A matcher is a claim, and this one was not doing what its comment said.** The
proxy's exclusions were written as prefixes matched at the start of a path, so
`opengraph-image` excluded `/opengraph-image.png` and *not*
`/commons/opengraph-image` — the card a crawler actually fetches for the front
door, and the exact case the comment named. Anchor exclusions with `$` while
you are there: written bare, `about` also excludes a room called `aboutish`, and
somebody standing in a room has a session that then quietly stops being
refreshed an hour later. `lib/auth/proxy.test.ts` compiles the real matcher and
checks a table of paths both ways.

**The artwork has three copies, and only one of them is edited.** The master
lives in `assets/`, and `node scripts/cut-artwork.mjs` writes the other two —
the 1200×630 share card and the 1600×840 landing poster. A new export went
straight into `public/` once, which is the served slot rather than the master,
and left the share card showing the previous picture to everybody who pasted a
link. `lib/brand/artwork.test.ts` re-cuts both and compares the bytes; `sharp`
is deterministic for a given version, so this is an equality rather than a
threshold. If it fails after a `sharp` upgrade the encoder changed, not the
artwork, and the fix is the same: run the script, commit what it writes.

**A drawn picture may not stand in for a generated one.** The landing page put
the poster under a heading saying "links look like the thing they point at",
which is a claim about the cards `lib/brand/og.tsx` makes out of `renderRoom` —
not about an illustration. Reported as "that image was generated by image
generation, it's not an accurate depiction of what a link to a room would look
like." The section now points an `img` straight at `/music/opengraph-image`, so
the picture is drawn by the thing being described and cannot go stale; the
poster moved to the end, where it asserts nothing and its alt text is forbidden
by test from calling itself a screenshot.

**A landing page is marketing, and marketing rots faster than code.** The copy
lives in `lib/marketing/landing.ts` alone, so `landing.test.ts` can check every
command it names against `COMMANDS` and the spelling guard can read it. The
demo in the hero is not copy at all: it is a list of commands run through the
real `createRunner` against the fixture world, so a renamed verb fails a test
rather than playing a session the site would refuse. One rule shapes the script
— **nothing in it may start the signup**, because while the session is asking,
the runner treats anything typed as the answer, and a visitor taking over would
find their first tapped command submitted as their name.

`components/Demo.tsx` is deliberately not `Shell`: that component owns the
viewport — `visualViewport` maths on the document root, `pushState` on every
move, scroll capture, a service worker — all of which is correct for the site
and wrong inside a page. The demo world itself lives in `lib/shell/demo.ts`,
shared with `Shell`, because two fixtures are free to drift from each other as
well as from the site.

**A descendant selector will eat the tones inside it.** `.proof p` also matched
every `.line` in the sample below it — one class more specific than
`.line-accent` — so every tone collapsed to the same colour and the samples
quietly stopped being pictures of the interface. It does not look like a bug, it
looks like a slightly dull page, which is why it was found by reading computed
styles rather than by looking. `.proof > p` fixes it and an e2e assertion holds
it: the accent lines must equal `--accent`, and the sample must contain more
than two distinct colours.

**The fixture Env must not lie.** The e2e suite runs entirely against
`fixtureEnv`, so a fixture that disagrees with the database is a green suite
over a broken site — not a smaller problem than a bug, a bigger one, because it
also removes the thing that would have told you. This has bitten once already:
`search_said` covered replies while the fixture did not, which made "find
reaches replies" a claim proved only in `test:db` and false in the app anybody
clicked. `lib/commands/rooms.test.ts` has a block that exists purely to pin the
two together; add to it when you add behaviour to one side.

The demo's *writer* was the same defect wearing different clothes, and it
survived years because a comment described it instead of a test closing it:
`fixtureWriter` returned an address and kept nothing, so everything typed into
the demo vanished the moment you looked again, and it counted replies from zero
per post — so answering a thread with two in it announced "reply 1". It writes
into its own copy of the seed now, and `e2e/rooms.spec.ts` walks say → look and
reply → go and checks both. Anchor those assertions: `toContainText` matches the
*echo* of what was typed, so the first version of that test passed with the
write removed.

**A derived flag is not the same as the fact it approximates.** `rooms.curated`
started as `created_by is null`, which is identical until `created_by` is
nulled — and it is `on delete set null`, so erasing whoever opened a room would
have promoted it to permanent lobby furniture nobody chose. If two questions can
ever diverge, they get two columns.

**A wall is a room with an owner, and the lobby never shows one.**
`room_overview` filters `owner_id is null`. That single filter is the whole of
§4.2's mitigation; without it a room-per-person is exactly the forty-rooms
failure the doc warns about.

**Nothing may hold the prompt without a limit.** It runs one command at a time,
so a command that waits is every command waiting. `install` once froze it on a
browser dialog; then `look` on a phone froze it for twenty-odd seconds behind a
slow connection, because supabase-js has no request timeout and quietly retries
reads after 1s, 2s and 4s. `lib/shell/deadline.ts` holds both limits: every
browser request gives up at 10s, and the prompt itself at 15s whatever the
command is waiting on. The request timeout fails as an `AbortError` on purpose —
it is the one failure postgrest-js does not retry, and `deadline.test.ts` proves
it against the real client.

---

## Before you push

```bash
npm test && npm run test:e2e && npm run test:db && npm run build
```

All four, every time. They cover different things and each has caught something
the others could not: the unit suite catches wording and shape, e2e catches
layout and anything involving a real browser, `test:db` catches every claim
about what the database enforces, and `build` catches the type errors that only
appear under Next's compiler.

`npm run dev:demo` and an actual phone is the fifth suite, and the only one that
can answer §4.5.
