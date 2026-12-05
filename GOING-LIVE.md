# Going live

Everything in this file is configuration, not code. The code is done and tested;
what is left is pointing it at real services and checking that the parts which
have never executed against a real project actually do.

Work top to bottom. Each step says how to tell it worked, because several of
these fail silently — the site keeps loading and one feature is quietly dead.

---

## 1. The database

Your project was set up when there were three migrations. There are now
thirty-seven. What the rest add: the column-scoped grants that close two console
bypasses, mail, the kill switch, rename, erasure, walls, rooms people make, the
feed, three more rooms, the daily email, rooms that grew out of a room, that
email being on by default, never mailing an address that cannot receive, a
lobby that uses its index, replies you can answer, posts with paragraphs in
them, `hello` reserved so the landing page cannot shadow a room, the permanent rooms
marked by name so none of them can fade off the lobby, room descriptions up to
100 characters with `describe` for whoever made the room, `report` and the
admin dashboard, search results that say which reply a hit is (either order
with the deploy is fine — the app copes without it), commons described as
"general talk, any topic" (`20261021000000`; until it lands, commons keeps
saying "everything, briefly"), rooms that grew out of another room leaving the
lobby (`20261022000000`; until it lands they stay listed and nothing breaks),
`older` on somebody's page and `find --limit` up to 100 (`20261023000000`; until
it lands `older` there says it isn't switched on and everything else works),
direct answers to your replies counted as mail (`20261110000000`),
push notifications on your phone (`20261110010000`; until it lands, and until
`VAPID_PRIVATE_KEY` is set, nobody is offered them — see 2b),
push notifications that say who answered (`20261201000000`; until it lands
they say "one reply is waiting"),
team updates, opt-in (`20261201010000`; until it lands `news` says it isn't
switched on and signup doesn't ask — nothing sends updates yet, see 2c),
"push notifications" rather than "alerts" in the three messages the database
gives when it refuses one (`20261205000000`; wording only — until it lands
those three still say "alerts", and either order with the deploy is fine),
and the grant sweep below. **None of their features work until they are applied**, and none of
them fail at build time — they fail in somebody's browser.

**The two to apply first, if you apply nothing else.** Both are security fixes,
and both are invisible until somebody goes looking.

`20260805050000_insert_grants.sql` — without it a browser can insert rows into
`profiles` directly, verified column and all.

`20260812020000_grants_are_a_denylist.sql` — two things. It stops any signed-in
account marking *itself* verified with one line from the browser console, which
was the whole of the §4.7 gate; and it takes back the privileges a Supabase
project grants to `anon` and `authenticated` on every new table before a
migration ever runs. Those included TRUNCATE, which row-level security does not
filter — so `truncate posts cascade` from the publishable key emptied the site.
Nothing in the app used the verb and PostgREST does not speak it, which is why
this was survivable, but it was one grant away from not being.

> Applying it changes what the browser may do, so it is worth checking after.
> Load the site signed out and read a room: if posts render, the column grants
> landed. Then follow a magic link and confirm the §4.7 gate opens — that path
> now runs `mark_verified(uuid)` under the service role, so it needs
> `SUPABASE_SERVICE_ROLE_KEY` set on the deploy, which §2 covers.

Find out what you actually have:

```bash
DATABASE_URL='postgresql://postgres:...@db.<ref>.supabase.co:5432/postgres' \
  ./scripts/db-check.sh
```

The connection string is **Project Settings → Database → Connection string →
URI**. It contains your database password.

Then apply what's missing:

```bash
DATABASE_URL='...' ./scripts/db-deploy.sh
```

**No psql, or a brand new project?** `supabase/setup.sql` is every migration and
the seed in one file, generated from the same directory `db-deploy.sh` walks.
Open it, copy it, and paste it into **SQL Editor → New query → Run**. There is
nothing to fill in. It lands in one transaction, so a paste that fails partway
leaves the project untouched rather than half-built.

Use it only on a project with nothing in it. Against one that already has the
schema it fails on the first `create table` and rolls back — correct, but
`db-deploy.sh` is the tool there, since it applies only what is missing.

**Moving to a different Supabase account?** `scripts/db-move.sql` carries the
accounts, rooms, posts, replies, released names and email opt-ins across. Run
`setup.sql` on the new project first; the move file explains the rest and ends
with a check you run on both sides. Two things it will tell you and are worth
knowing going in: everybody is signed out by the move, because the new project
mints its own JWT secret and they come back with `login <name>`; and commons is
not carried, because commons keeps nothing.

**The check at the end: the two fingerprint lines must be identical on both
sides.** Matching counts are not enough — an earlier version of this file moved
every reply, matched every count, and still renumbered replies and dropped
which reply each one answered. The fingerprints hash the addresses, the links
and the words, so that kind of loss shows up as a different string. `npm run
test:db` now performs a real move between two databases and fails if they
differ.

This is safe to run repeatedly now. On its first run against an existing project
it probes for each migration, records the ones already there, and applies only
the rest — nothing runs twice and nothing is skipped.

**Worked when:** `db-check.sh` shows all thirty-seven as `applied`, every room has
something in the last two columns, and the anon role reads all five objects.

### Reports and the admin dashboard

`report` lets anybody with a confirmed email flag a room somebody made, a post,
or a reply. When three different people report the same thing it is hidden
until somebody looks — nothing is deleted. The dashboard at **/admin** lists
everything reported and everything hidden, with restore, hide and dismiss, and
the number of reports it takes.

Nobody is an admin until you make them one, and only the database can:

```sql
insert into public.admins (profile_id)
select id from public.profiles where name = 'yourname';
```

Then sign in at the prompt as that name and open `/admin`. To remove someone:
`delete from public.admins where profile_id = (select id from public.profiles where name = 'theirname');`

What an admin can do is deliberately narrow — hide, restore, dismiss reports,
set the threshold. Banning and erasing stay in `scripts/moderate.sh`. Every
admin action, and every automatic hide, is written to `public.moderation_log`.

After a move to a new Supabase account, add yourself as an admin again — the
move carries hidden posts and rooms, but not the list of admins or open reports.

### A room exists but the lobby does not list it

```bash
DATABASE_URL='...' psql "$DATABASE_URL" -f scripts/lobby-check.sql
```

Read-only, and pasteable into the SQL Editor if you have no psql. It prints
every room and why it is or is not on the front page.

The answer is usually **faded**: a room that is not furniture drops out of the
lobby after fourteen days with nothing said in it. That is deliberate (§4.2 —
the lobby is a building, not a directory) and it is not a deletion; the room is
still there and `go <name>` still opens it. It is invisible rather than
announced, though: the lobby's "N more rooms" line counts only rooms it could
have shown, so a faded room leaves no trace on the page.

A **permanent** room must never fade, which is what `curated` is for. If the
check shows one of the ten with `furniture = f`, read the `made_by_hand` column
next to it:

- `made_by_hand = f` — the repairs have not run. `db-deploy.sh`.
- `made_by_hand = t` — **this is the one that bit.** Every repair before
  `20260907000000` marked the permanent set with `where created_by is null`,
  reading "nobody is recorded as having made this" as "the seed inserted it".
  A permanent room that exists because somebody typed `make builders` is
  outside all of them, so it never became furniture and faded like any other
  room. `builders` is the likeliest to be in that state: it was added to the
  seed after launch, so a project seeded before that never received it.

`20260907000000_furniture_is_named.sql` fixes both by naming the ten slugs
instead of guessing at them. Apply it with `db-deploy.sh`, or run it directly —
it is two `update`s and safe to re-run.

---

## 2. Netlify environment

**Site configuration → Environment variables.** These must exist:

| Variable | Value | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project>.supabase.co` | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon key | public by design; RLS decides what it reads |
| `SUPABASE_SERVICE_ROLE_KEY` | the service_role key | **server only** — bypasses every policy |
| `NEXT_PUBLIC_SITE_URL` | `https://typd.run` | where the magic link comes back to |
| `RESEND_API_KEY` | from Resend | leave blank and keys go to the server log instead |
| `MAIL_FROM` | `typd <key@typd.run>` | must be a verified domain at Resend. Unset, it defaults to this — so keep it on an already-verified address until typd.run is |
| `DIGEST_SECRET` | a long random string | leave it unset and the daily email route is **off**, not open |
| `VAPID_PRIVATE_KEY` | the private half of the push notification keys | **server only**. Unset, push notifications are off and never offered |
| `VAPID_SUBJECT` | optional, `mailto:you@...` | who push services can contact; defaults to the contact address |

The public half of the push notification keys, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, is in
`netlify.toml`, not here, so previews have it too. The two halves must be a pair;
replacing them stops every device's push notifications until each asks again.

`NEXT_PUBLIC_*` values are compiled into the browser bundle **at build time**.
Adding one changes nothing until you redeploy. Set them first, then deploy.

If `NEXT_PUBLIC_USE_FIXTURES` is set anywhere, remove it — it serves the demo
content and writes nothing.

**Worked when:** the site loads and shows the rooms rather than
"thewall needs a supabase project."

---

## 2a. The daily email, if you want it at all

Nothing here is required. With no `DIGEST_SECRET` the route answers 503 and no
email is ever sent — which is a working deployment, just one where the setting
records a preference nothing acts on.

**Accounts are opted in; the site is not.** Every account is on from the moment
it exists and off the moment somebody types `notify off`. Nothing actually goes
out until you schedule the job below, so the site-wide switch is this section
and the per-person one is theirs.

Three things bound it, and they are why on-by-default is defensible rather than
rude. Nothing is sent to an address until somebody has followed a key that
arrived in it, so a stranger whose address was typed into a signup box gets one
key and never hears from this site again. It is at most one a day, only on a day
somebody actually answered them. And every one carries both a visible link and
the RFC 8058 header a mail client can act on without opening anything.

If you would rather existing accounts were left alone and only new ones default
on, delete the backfill statement in
`20260808000000_notify_on_by_default.sql` before applying it — the file says
which one and why.

`netlify/functions/daily-digest.mts` calls it every day at 15:00 UTC (8:00 in
Phoenix). Netlify runs scheduled functions on the production deploy only. To
run it by hand:

```
curl -fsS -X POST https://typd.run/api/digest \
  -H "authorization: Bearer $DIGEST_SECRET"
```

A POST, and with a secret, on purpose. A GET that sends mail is one crawler
away from sending it twice, and link prefetchers follow GETs.

It answers `{"sent":N,"due":M}`. `due` is who had something waiting; `sent` is
who the provider accepted. Only the ones actually sent to are stamped, so a
provider outage costs one run rather than everybody's day.

**Pick a civilised hour.** It sends in one burst, and the timestamp people see
is whenever you scheduled it. Something like 17:00 in the timezone most of them
are in.

**Worked when:** running it by hand answers `{"sent":0,"due":0}` on a quiet
site, and `401` without the header.

---

## 2b. Push notifications

Three things, in this order, and push notifications stay off until all three are done.

1. `VAPID_PRIVATE_KEY` in Netlify (section 2), and a deploy after it.
2. The migration `20261110010000_push.sql`. It also enables `pg_net`, which the
   database uses to signal a reply. If enabling fails, the migration says so in
   a notice and replies simply do not signal; check with
   `select extname from pg_extension where extname = 'pg_net';`
3. The site address, which starts empty so no other database can signal
   production:

```
update public.push_settings set kick_url = 'https://typd.run/api/push/kick';
```

`netlify/functions/push-sweep.mts` calls the same route every hour as a
backstop, since `pg_net` does not retry.

**Worked when:** `curl -s https://typd.run/api/push/status` answers
`{"ready":true}`, a verified account is asked "want a push notification…" after
saying something in a room, and a reply from a second account shows a push
notification within a few seconds. On an iPhone that needs iOS 16.4 or later and the site on the home
screen.

---

## 2c. Updates from the team

Opt-in, and only recorded so far. `20261201010000_team_updates.sql` stores who
said yes, when, and how; signup asks once after the account exists, and `news
on` / `news off` change it. Existing accounts are off: nothing is switched on for
anybody.

**Nothing sends updates yet.** Whatever does must take its list from
`news_recipients()` — said yes, verified, not banned, a deliverable address — and
put `newsUnsubscribeUrl(site, token)` (in `lib/auth/digest.ts`) at the bottom of
each, with the same RFC 8058 headers the daily email uses. The link turns
updates off and nothing else.

---

## 2d. Moving from thewall.social to typd.run

thewall is now **typd**, at **typd.run**. Everything a person sees says typd;
what browsers and the database already hold under the old name — storage keys,
the notification tag, `THEWALL`-style env names, the repo — is unchanged on
purpose. The code is ready; these are the steps, in this order. None of them is
done by the code.

1. **Artwork.** `assets/thewallopengraph.png` (and the two cuts made from it,
   `public/thewallopengraph.png` and `app/opengraph-image.png`) have
   "thewall.social" painted in. Export new artwork to the same path and run
   `node scripts/cut-artwork.mjs`. Until then the landing poster and the
   front-door share card still show the old name.
2. **Resend:** add and verify `typd.run` (SPF, DKIM, return-path). Only then set
   `MAIL_FROM=typd <key@typd.run>`. Until then leave `MAIL_FROM` on the address
   that already works — unset, it defaults to `typd <key@typd.run>`, and keys
   would be refused.
3. **Netlify** (site `046e9952-6b16-4b18-af62-99c753c56b8a`): add `typd.run` as a
   custom domain and make it **primary**; keep `thewall.social` and
   `www.thewall.social` as domain aliases. Set `NEXT_PUBLIC_SITE_URL=https://typd.run`
   and redeploy (it is baked in at build). `URL` follows the primary domain by
   itself, which is what the scheduled functions read.
4. **DNS at the registrar:** point `typd.run` at Netlify (Netlify DNS
   nameservers, or the A/ALIAS and CNAME records it gives you). When changing
   anything for `thewall.social`, **keep its MX records and its Resend records**
   — `hello@thewall.social` is still the contact address and the sender until
   step 2 is done.
5. **Supabase → Authentication → URL Configuration:** Site URL
   `https://typd.run`; add `https://typd.run/auth/callback` to Redirect URLs.
   Keys are verified by this site's own `/auth/callback` (`verifyOtp` with the
   token from the link), so the allow-list is not on the critical path, but the
   two should agree.
6. **Push notifications:** `update public.push_settings set kick_url = 'https://typd.run/api/push/kick';`
   The old address answers with a redirect and `pg_net` does not follow one, so
   until this is changed only the hourly backstop sends them.

**What carries over, and what does not.**

- **Links already sent** — sign-in keys, unsubscribe links, shared addresses —
  redirect with their path and query, so they work. A mail client's one-click
  unsubscribe POST to an old address may not follow a redirect; the link itself
  does.
- **Being signed in does not.** Sessions are cookies, and cookies belong to a
  domain: everybody is signed out on typd.run and needs `login` and their name.
- **Theme and hints do not** either — they are in the browser's storage for the
  old domain, which typd.run cannot read. The keys keep their names so nothing
  is lost for anybody still on the old one.
- **Push notifications keep arriving** on devices that turned them on at thewall.social: a
  push subscription is addressed to the push service, not to this site, and the
  old domain's worker still shows it. Tapping one opens the old address, which
  redirects. But typd.run cannot see that subscription, so `notify` there says
  push notifications are off, and saying yes again gives that browser a second
  one — **duplicate push notifications on that device** until the old one is
  pruned.
- **Home-screen apps installed from thewall.social** open the old address,
  which redirects off-origin into an in-app browser view, signed out. Remove the
  old icon and add typd.run again.
- **After about a month,** prune the old subscriptions: they are the ones never
  opened on typd.run, since opening the site marks a device used.

  ```
  delete from public.push_subscriptions where last_used_at < '<the day typd.run went live>';
  ```

**What to tell people** (a commons post): thewall is now typd, at typd.run; old
links still work; you will need to `login` again there; if you added it to your
home screen, remove the old icon and add typd.run; if you had push
notifications on, open typd.run and type `notify push on` — and expect a
doubled notification or two until the old ones are cleared out. And, because
the privacy policy and terms are re-dated for it: the site now says "push
notifications" where it said "alerts". That is wording only — nothing changes
about what is sent, to whom, or what is kept.

---

## 3. The domain

Point `typd.run` at Netlify (**Domain management → Add a domain**), make it the
primary domain, and let it issue the certificate. `thewall.social` and
`www.thewall.social` stay on the site as domain aliases so the redirects in
`netlify.toml` can answer for them — see 2d. Until this is done, `NEXT_PUBLIC_SITE_URL` should
stay as the `.netlify.app` origin — a magic link pointing at a domain that does
not resolve yet is worse than one pointing at an ugly URL.

**Worked when:** `https://typd.run` loads over HTTPS with no warning, and `https://thewall.social/music?x=1` lands on `https://typd.run/music?x=1`.

---

## 4. Supabase redirect allowlist

**Authentication → URL Configuration.**

- **Site URL:** `https://typd.run`
- **Redirect URLs:** add `https://typd.run/auth/callback` (and `https://typd.run/**`
  if you prefer a pattern). Leave the `thewall.social` entries until the move
  has settled; removing them buys nothing.

Without this the magic link is refused when it arrives, which reads to the
person clicking it as the link being broken.

**Worked when:** the walk's step 4 link signs you in instead of showing an error.

---

## 5. Email

Resend needs `typd.run` verified before it will send from it: **Domains →
Add domain**, then add the DNS records it gives you (SPF, DKIM, and it will ask
for a return-path record too).

Until that is verified, `MAIL_FROM` cannot use the domain and sending fails —
the app handles this without breaking (`resend` in the prompt says the address
did not take the mail), but nobody can verify an account, which means everybody
is stuck after one post.

Also keep `hello@thewall.social` receiving mail — it is still `CONTACT` (see 2d). Both published
documents name it as the way to make an access, correction or deletion request,
and an address in a privacy policy that bounces is worse than no address.

**Worked when:** the walk's step 4 puts a real email in a real inbox.

---

## 6. The governing law — set, and worth checking once

**Set to Arizona.** `jurisdiction()` in `lib/legal/documents.ts` returns the law
of the State of Arizona and its courts, and the "not set yet" notices that used
to appear on `/terms` and in the `terms` command are gone automatically.

It names a **state**, not the country, and that is not a formality: contract and
consumer law in the US is state law, so "governed by the laws of the United
States" names nothing a court could apply. A test now refuses a bare federal
country name for exactly that reason. Canada names a province; most other places
the country is enough.

The clause is about **where you are** — not where visitors are. Somebody in the
UK using the site does not make UK law govern the terms. What protects them is
already written and unaffected by this: the privacy policy is written to the
GDPR, and the Law section preserves consumer rights that cannot be signed away,
including the right to bring a claim in their own local courts. So welcome UK and
EU visitors freely.

If you move, or if this was never right, change `law` and `courts` together —
they are one decision and a mismatched pair is worse than either.

While you are in that file: `CONTACT` is `hello@thewall.social`, which needs to
receive mail per step 5. That is now the only unfinished item in either document.

### How agreement is collected

Worth knowing before you launch, because it is the part people get wrong. There
is no checkbox — §6 rules out forms — so the terms are agreed to at the one
moment somebody deliberately makes an account: the prompt says so immediately
above the answer that creates it, and `terms` and `privacy` both work from
inside that question. `profiles.terms_accepted_at` and `terms_version` are
written by the signup route under the service role.

**If you change the terms, change `LAST_UPDATED` in the same edit.** New accounts
record whichever string is there, so leaving it stale means the record says
people agreed to a version that was already gone.

---

## 7. Walk it once, on a phone

None of this has run against a real Supabase project. The suites cover fixtures,
schema and layout — they cannot cover PostgREST, GoTrue or Resend. So the last
step is fifteen minutes of doing it by hand, on a phone, because §8 makes mobile
the kill condition.

1. Open `thewall.social` in a private window. You should land in commons and be
   able to read everything without being asked anything.
2. `go music`, `go 12` — the post and its replies.
3. `say something` — it asks for a name, then an email, then posts the sentence
   you already typed without you retyping it.
4. **Check the inbox.** The key should be there — a short code first, and a
   link below it. Click the link. You come back signed in and verified.
5. `say something else` — this only works if step 4 actually worked. If it says
   "check your email", verification did not land.
6. **Now the code, which is the half no suite can reach.** In a *new* private
   window: `login <that name>`, then type the six characters from the email at
   the prompt. It should say "you're <name> again" and the prompt label should
   change without the page moving.

   This is the step that matters most on a phone, and the one to be most
   suspicious of. Everything else in this walk has been exercised by fixtures;
   `verifyOtp({ email, token, type: 'magiclink' })` has never run against a real
   GoTrue from this codebase. If the code is refused while the link in the same
   email works, the `type` is the thing to change — try `'email'`.

   Then try the same thing the way it actually gets used: open the email in the
   Gmail app, tap the link, and confirm you end up signed in *inside Gmail* and
   still a guest in Safari. That is the bug this exists for, and it should still
   be true — nothing here fixes the link, it just stops the link being the only
   door.
7. Open a second browser, sign up as somebody else, reply to your post.
8. Back in the first: `mail` should show the reply with its `room/id`, and the
   count line should appear above the prompt. **This is the one that was broken
   until just now** — `mailCount` was declared, threaded through and never set,
   so the count never polled. Worth confirming.
9. `rename something_else`, then `~something_else` in the URL.
10. `theme black`, reload, still black.
11. In commons, with both browsers open: say something in one and watch it
    appear in the other without a refresh.
12. `make` a room from inside another room, then walk back into the first: it
    should list the new one at the bottom as having grown out of it.

Anything that fails here fails in a way no test could have caught, which is
exactly why the walk exists.

---

## Adding it to a phone

Nothing to configure — the manifest and the icons are generated by the build,
and `public/sw.js` is served as a static file. Two things worth knowing:

- **It needs HTTPS**, which the deploy already has. On plain http a browser will
  not register the worker and will never offer to install, and both fail
  silently.
- **Chrome decides when a site is eligible** and fires the event on its own
  schedule. `install` before that lands falls back to naming the browser menu,
  which is also what every non-Chrome browser gets. On iOS there is no API at
  all and there never has been, so it prints the two taps instead.

Check it with `doctor`'s build line first if it seems not to be offering: a
manifest change needs a deploy like everything else.

## When something is wrong

Type **`doctor`** at the prompt. It is hidden — it is not in `help` and nobody
arriving needs it — and it reports the things that otherwise cannot be told
apart from each other:

```
  build            7bf4c9a on main          ← is the fix even deployed?
  here             https://typd.run
  site url         https://typd.run   ← a mismatch breaks the magic link
  session          signed in
  name             jameson
! verified         no — the key was never recorded
  ...verify_to_continue     applied
! ...mail                   NOT APPLIED
```

The build line is the one that matters most. A code bug, an unapplied
migration, and "that is not deployed yet" all present as the same sentence on
screen, and without this there is nothing on the page that separates them.

`site url` deserves its own look: `NEXT_PUBLIC_SITE_URL` is where the magic
link comes back to, and the session cookie belongs to whichever host the
callback ran on. If it says `thewallsocial.netlify.app` while you are reading
`thewall.social`, following a key signs you in on the other origin and leaves
you a guest on this one.

### "I changed the share card and X is still showing the old one"

Expected, and there is nothing to fix in the code. X caches a scrape for about
a week, keyed on the URL, and the Card Validator that used to force a refresh
was retired in 2022 — there is no public way to purge it. Deleting the post
that showed the old card does not clear it either.

Two things that do work:

- **Share it once with a query string** — `thewall.social/?v=2`. X has never
  seen that URL, so it scrapes it fresh, and the redirect carries the query
  through to commons. Any word will do; it is thrown away by the app.
- **Wait.** The bare domain re-scrapes on its own once the entry expires.

Deliberately absent, and worth not adding by mistake: an `og:url` tag. It tells
a crawler the canonical address of the page, which would let X fold `?v=2`
straight back into the cached entry for the bare domain — turning the one
workaround that exists into another way of seeing the old card.

What is on our side of the line is already done. The image sits at a new path
with a fresh content hash, so a crawler that does re-fetch cannot be handed the
old bytes; and `/` redirects to commons, so **commons serves the fixed card** —
without that, the poster is not what a link to the domain previews as at all.
See `lib/brand/og.test.ts` and `e2e/share-card.spec.ts`, which walk the
redirect the way a crawler does and compare the bytes.

### "The link says my domain, but following it lands on netlify.app"

A different fault from the one below, with the same result. The callback used
to build its redirect from `request.url`, and inside a route handler on Netlify
that is the **internal** deploy URL rather than the address the person typed —
so a key that correctly said `thewall.social` bounced to a deploy-scoped
`…--site.netlify.app` host that appears in no configuration anywhere, and the
session cookie was set over there.

Fixed in the code: the callback now sends a **relative** `Location`, which
cannot name the wrong host because it never names one. Nothing to configure. If
you are still seeing it, you are on a build from before that fix — check
`doctor`'s build line.

### "I signed up, followed the link, and it still doesn't know me"

All of these are the same fault, and it is `site url` above:

- the link in the email points at `*.netlify.app` and not your domain
- following it and coming back still asks what you want to be called
- `say` keeps answering "check your email to keep saying things"
- `resend` answers "this browser isn't signed in"

One cause: the key was sent to a different origin, so the session and the
verification both landed over there. Nothing is broken and nothing is lost —
the account exists, the name is yours.

**The fix:** set `NEXT_PUBLIC_SITE_URL` to the address people actually type,
then **redeploy** — it is a `NEXT_PUBLIC_` value, so it is baked in at build
time and changing it in the Netlify UI does nothing until the next build. Add
the same URL to Supabase under Authentication → URL Configuration → Redirect
URLs. Then `resend` from the real domain and follow that key.

The code prefers the origin a request actually came from, so long as Netlify
vouches for it (`URL`, `DEPLOY_PRIME_URL`), which fixes this on its own when
your custom domain is the site's **primary** domain rather than an alias. Set
the variable anyway — it is the fallback, and it is what `doctor` compares
against.

For the database side, `./scripts/db-check.sh` is the authoritative list.

---

### Dependencies, and the one that is pinned

`npm audit --omit=dev` is the check that matters — dev-only advisories are about
a build machine, not about anybody using the site. It should say zero.

Two are held there by `overrides` in `package.json` rather than by upgrading the
thing that pulls them in: **postcss** and **sharp** both arrive under `next`,
and both had high-severity advisories — sharp's are four libvips CVEs, and sharp
is what renders the share cards. The override takes the patched version without
moving the framework.

**`next` is pinned exactly, and that is deliberate.** Letting `npm install`
resolve `^16.2.12` picked up 16.3.0, which broke three signup assertions: a
magic link arriving at `/?key=ok` no longer reported anything, because the
outcome is read from the query after a redirect and 16.3 changed something about
that path. Nothing in this repo had changed. Upgrade it on purpose, with the
suites in front of you, not as a side effect of installing something else.

## 8. Know how to turn it off

Before anyone else is on it, run these once so they are not new to you at 2am:

```bash
DATABASE_URL='...' ./scripts/moderate.sh who
DATABASE_URL='...' ./scripts/moderate.sh look <yourname>
```

The levers are `ban`, `hide`, `close` and `forget` — everything except `forget`
is reversible, and `forget` asks before it runs. `./scripts/moderate.sh` with no
arguments lists them.

The same script opens a curated room — one that sits in the lobby permanently,
rather than fading when it goes quiet: `new-room <slug> <gloss>`, then `post-as
<room> <name> <body>` so it does not sit empty. That is the difference between
it and `make`, which anybody verified can now use: a room somebody makes lives
in the lobby only while people are talking in it. A room made either way is in
that database only — `CHANGING-IT.md` covers putting it in the seed as well.

**When you add a route under `app/`, add it to `reserved_slugs`** in the same
change, or somebody can take that name as a room and their room becomes
unreachable by URL.

---

## Still deliberately not done

- **§4.6's reserved names.** Renaming releases the old handle immediately, by
  your call. The guard is disclosure: a name that changed hands recently says so
  on the profile of whoever holds it now.
- **Backups.** Supabase's own are whatever your plan includes. Nothing here adds
  to them, and the terms say so rather than implying otherwise.
- **Anything §4.2, §4.3 and §6 argue for leaving out** — user-created rooms,
  threading, private messages.

Walls used to be on that list. They are built now, as rooms with owners
(`~name`), and the one thing they do not get is a line in the lobby — which is
where §4.2's "forty rooms with three people each kills the entire feeling"
actually applies. `scripts/moderate.sh` reaches them like any other room.
