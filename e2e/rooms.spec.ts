import { expect, test, type Page } from '@playwright/test'

/**
 * §4.2, reopened, walked on a phone.
 *
 * The doc closes room creation because "40 rooms with three people each kills
 * the entire feeling". Creation is open now, so what has to be true is the
 * thing that warning was actually about: the lobby.
 */

const prompt = (page: Page) => page.getByTestId('prompt-input')
const scrollback = (page: Page) => page.getByTestId('scrollback')
const label = (page: Page) => page.getByTestId('prompt-label')

async function type(page: Page, text: string) {
  await prompt(page).fill(text)
  await prompt(page).press('Enter')
}

async function withName(page: Page) {
  await page.goto('/music')
  await type(page, 'say something to make an account with')
  await type(page, 'roommaker')
  await type(page, 'roommaker@example.com')
  await expect(label(page)).toHaveText('roommaker:music$')
}

test('make walks you into the room it just made, and the url follows', async ({ page }) => {
  await withName(page)

  await type(page, 'make garden what you are growing')
  // Standing in music, so it asks whether music should list it — see the
  // lineage tests below. Not what this walk is about, so: no.
  await expect(scrollback(page)).toContainText('make garden here?')
  await type(page, 'n')
  await expect(scrollback(page)).toContainText('garden is open')
  await expect(label(page)).toHaveText('roommaker:garden$')
  await expect(page).toHaveURL(/\/garden$/)

  // §5 — an empty room is worse than no room, so it says what to do about it.
  await expect(scrollback(page)).toContainText('nothing here yet')

  // And it is a real room: you can say something in it like any other.
  await type(page, 'say four tomato plants and a lot of optimism')
  await expect(scrollback(page)).toContainText('garden/')
})

test('a new room joins the lobby as a room, not as a second tier', async ({ page }) => {
  await withName(page)
  await type(page, 'make garden what you are growing')
  await type(page, 'n')
  await type(page, 'say four tomato plants and a lot of optimism')

  await type(page, 'leave')
  const lines = await scrollback(page).innerText()
  expect(lines).toContain('garden')

  // No heading over it. The lobby used to print made rooms in their own
  // section, which read as — and was — a lower shelf.
  expect(lines).not.toContain('rooms people made')

  // And it ranks like anything else: something was just said in it, so it is
  // the line nearest the prompt, below rooms that were here first.
  expect(lines.lastIndexOf('garden')).toBeGreaterThan(lines.lastIndexOf('music'))
})

test('make asks what a room is for, and opens it on the answer', async ({ page }) => {
  // `make onions` used to be refused with "try: make onions what you are
  // growing" — an example carrying a different room's description, which got
  // copied verbatim, because an example you are told to try is an instruction.
  await withName(page)

  await type(page, 'make onions')
  await expect(scrollback(page)).toContainText('what is onions for?')
  await expect(scrollback(page)).not.toContainText('what you are growing')

  await type(page, 'the allium bed, and what to do with it')
  // The parent question comes after the gloss, so nobody answers y about a
  // room they have not finished describing.
  await expect(scrollback(page)).toContainText('make onions here?')
  await type(page, 'n')
  await expect(scrollback(page)).toContainText('onions is open')
  // The prompt follows, which is the half that is easy to leave out.
  await expect(label(page)).toHaveText('roommaker:onions$')
  await expect(page).toHaveURL(/\/onions$/)
})

test('the docs are somewhere you can see them in help', async ({ page }) => {
  // "I can't find how to get to the docs in thewall." They were listed
  // thirteenth and fourteenth of fifteen, below the fold on a phone.
  await page.goto('/music')
  await type(page, 'help')

  await expect(scrollback(page)).toContainText('and anywhere:')
  await expect(scrollback(page)).toContainText('terms — ')
  await expect(scrollback(page)).toContainText('privacy — ')

  // And they work from where they are named.
  await type(page, 'terms')
  await expect(scrollback(page)).toContainText('what you write stays yours')
})

test('a room name already taken points at the room that has it', async ({ page }) => {
  await withName(page)
  await type(page, 'make music more music')
  await type(page, 'y')
  await expect(scrollback(page)).toContainText('already exists')
  await expect(scrollback(page)).toContainText('go music')
})

test('making a room is not something a guest is asked to sign up for', async ({ page }) => {
  await page.goto('/lobby')
  await type(page, 'make garden what you are growing')
  await expect(scrollback(page)).toContainText('you need a name first')
  // §3.9 asks at the moment of contribution, when there is a held sentence to
  // hand back. There is none here, so the ask would arrive empty.
  await expect(scrollback(page)).not.toContainText('what do you want to be called')
})

test('make is in help from everywhere, and explains itself', async ({ page }) => {
  for (const path of ['/lobby', '/music', '/commons']) {
    await page.goto(path)
    await type(page, 'help')
    await expect(scrollback(page), path).toContainText('make — create a new room')
  }

  await type(page, 'what make')
  await expect(scrollback(page)).toContainText('three a week')
  // The alias, named where a terminal-literate reader goes looking for it.
  await expect(scrollback(page)).toContainText('create')
})

test('find --rooms searches names and what rooms are for', async ({ page }) => {
  await page.goto('/lobby')

  await type(page, 'find --rooms kitchen')
  await expect(scrollback(page)).toContainText('what you cooked')

  // The half people forget they need: you remember what it was for.
  await type(page, 'find --rooms listening')
  await expect(scrollback(page)).toContainText('music')
  await expect(scrollback(page)).toContainText('go music to walk in')
})

test('a word that is a room name, not something said, points at the room', async ({ page }) => {
  await page.goto('/lobby')
  await type(page, 'find latenight')
  await expect(scrollback(page)).toContainText('nothing said about latenight')
  await expect(scrollback(page)).toContainText('quiet hours only')
})

test('--room still filters posts, which --rooms must not have taken over', async ({ page }) => {
  await page.goto('/lobby')
  await type(page, 'find --room=music records')
  await expect(scrollback(page)).toContainText('music/12')
})


test('feed is in the lobby, and the walls are not', async ({ page }) => {
  await page.goto('/lobby')

  // The arrangement in one assertion: one room in the listing holds what is on
  // every wall, so a door per person is not needed and §4.2 stays honoured.
  await expect(scrollback(page)).toContainText('feed')
  await expect(scrollback(page)).not.toContainText('~')
})

test('the feed shows walls, with the whole address on every line', async ({ page }) => {
  await page.goto('/lobby')
  await type(page, 'go feed')

  await expect(label(page)).toHaveText('guest:feed$')
  await expect(scrollback(page)).toContainText('~marisol/2')
  await expect(scrollback(page)).toContainText('neighbors own fans')

  // And the address it printed is the address `go` takes.
  await type(page, 'go ~marisol/2')
  await expect(label(page)).toHaveText('guest:~marisol/2$')
})

test('a bare number on the feed is refused, since it names two posts at once', async ({ page }) => {
  await page.goto('/feed')
  await type(page, 'go 2')
  await expect(scrollback(page)).toContainText('needs the name')
})

test('saying something on the feed puts it on your own wall', async ({ page }) => {
  await page.goto('/feed')
  await type(page, 'say a thing for my own wall')
  await type(page, 'wallposter')
  await type(page, 'wallposter@example.com')

  // §3.9 — the held sentence lands, and the wall it lands on is the one the
  // name it was just given owns. There was no `~name` to write down when the
  // sentence was captured.
  await expect(scrollback(page)).toContainText('and here it is:')
  await expect(scrollback(page)).toContainText('a thing for my own wall')
  await expect(scrollback(page)).toContainText('~wallposter/')
})


test('arriving at /feed from a link shows the feed, not an empty room', async ({ page }) => {
  /*
   * `go feed` was special-cased and this was not, so the bug lived on exactly
   * one route — the URL somebody arrives at from a link, which is the first
   * thing anybody sent here would see.
   */
  await page.goto('/feed')

  await expect(label(page)).toHaveText('guest:feed$')
  await expect(scrollback(page)).toContainText('~marisol/2')
  await expect(scrollback(page)).not.toContainText('nothing here yet')
})

test('the lobby line for feed comes from the walls it shows', async ({ page }) => {
  await page.goto('/lobby')
  const lobby = await scrollback(page).innerText()

  const at = lobby.indexOf('feed')
  expect(at).toBeGreaterThan(-1)
  // Whatever follows it must not be the empty-room line.
  expect(lobby.slice(at, at + 80)).not.toContain('quiet in here')
})

test('what you say on the feed comes back with an address that works there', async ({ page }) => {
  await page.goto('/feed')
  await type(page, 'say a thing for my own wall')
  await type(page, 'addressee')
  await type(page, 'addressee@example.com')

  // `go 7` is refused on the feed, so telling somebody to type it would be an
  // instruction that fails when followed.
  await expect(scrollback(page)).toContainText('~addressee/')
})

test('a room made from inside a room is listed at the bottom of that room', async ({ page }) => {
  /*
   * "Can you create a room within a room? Maybe 3-5 deep, for subtopics." This
   * is what got built instead of nesting, and this is the walk that proves it:
   * the new room's address has no parent in it, and the parent has one line
   * saying where people went.
   */
  await withName(page)

  await type(page, 'make bebop the fast stuff')
  // Made from inside music on purpose here, so: yes, attach it.
  await expect(scrollback(page)).toContainText('make bebop here?')
  await type(page, 'y')
  // A plain top-level address. Not /music/bebop — nothing is inside anything.
  await expect(page).toHaveURL(/\/bebop$/)
  await expect(label(page)).toHaveText('roommaker:bebop$')

  await type(page, 'go music')
  await expect(scrollback(page)).toContainText('grew out of here')
  // Two lines, the way the lobby lists a room: the name in accent, a word
  // about it under. It was one dim line and read as prose.
  await expect(scrollback(page).locator('p', { hasText: /^bebop$/ })).toHaveClass(/line-accent/)
  await expect(scrollback(page)).toContainText('the fast stuff')

  // The line is navigation: typing what it shows walks you there.
  await type(page, 'go bebop')
  await expect(label(page)).toHaveText('roommaker:bebop$')
})

test('a room made from the lobby is nobody’s subtopic', async ({ page }) => {
  await withName(page)
  await type(page, 'leave')
  await type(page, 'make garden what you are growing')

  await type(page, 'go music')
  await expect(scrollback(page)).not.toContainText('grew out of here')
})

test('saying n makes the room and leaves the room you were in alone', async ({ page }) => {
  /*
   * The reported accident, walked end to end: "imagine being in kitchen and
   * making a room for a board game and now you go into kitchen and that's one
   * of the rooms you see. and there's no way to move or undo it."
   *
   * `music` stands in for the kitchen. The point is that one keystroke gets you
   * the room you wanted without marking the room you were standing in — and
   * that the room is fully made either way, because a confirm that throws the
   * typing away would just train people to answer y.
   */
  await withName(page)

  await type(page, 'make boardgames tuesday nights')
  await expect(scrollback(page)).toContainText('nothing can take it off again')
  await type(page, 'n')

  // The room is real, and you are in it.
  await expect(scrollback(page)).toContainText('boardgames is open')
  await expect(label(page)).toHaveText('roommaker:boardgames$')
  await expect(page).toHaveURL(/\/boardgames$/)
  await expect(scrollback(page)).not.toContainText('grew out of')

  // And music is untouched, which is the whole point of asking.
  await type(page, 'go music')
  // The heading is the assertion, not the word: the scrollback still holds the
  // echo of `make boardgames tuesday nights` from a moment ago, so looking for
  // the room's name here would find somebody's own typing.
  await expect(scrollback(page)).not.toContainText('grew out of here')

  // Still an ordinary room, findable by name from anywhere.
  await type(page, 'go boardgames')
  await expect(label(page)).toHaveText('roommaker:boardgames$')
})

test('create is on the help list, under the word somebody would look for', async ({ page }) => {
  // Reported as "create doesn't appear to be showing in the help menu". It was
  // there, glossed "start a new room" — the right verb and the wrong word.
  await page.goto('/music')
  await type(page, 'help')

  const lines = (await scrollback(page).innerText()).split('\n')
  const make = lines.find((line) => line.startsWith('make —'))
  expect(make).toContain('create')
})

test('you can answer a reply, and the thread says which one', async ({ page }) => {
  /*
   * "I want to be able to reply to replies." §4.3 gave replies no address, so
   * there was nothing to answer — a thread with six replies was six people
   * talking past each other.
   *
   * Flat and pointed, not nested: reply 3 answers reply 1 and is still printed
   * after reply 2, at the same indentation, with `→ 1` saying what it means.
   */
  await page.goto('/music/12')
  await type(page, 'reply 1 that is exactly the bit i meant')
  await type(page, 'threader')
  await type(page, 'threader@example.com')

  await expect(scrollback(page)).toContainText('→ 1')

  // The aim is dim, with the verb — it is an address, not part of the sentence.
  const echo = scrollback(page).locator('p', { hasText: 'that is exactly the bit i meant' }).first()
  await expect(echo.locator('.line-prefix')).toHaveText('guest:music/12$ reply 1')

  // And a plain reply still answers the post, which is what it always meant.
  await type(page, 'reply and the rest of it too')
  const plain = scrollback(page).locator('p', { hasText: /^\d+ {2}threader, just now$/ }).last()
  await expect(plain).not.toContainText('→')
})

test('the post says how to answer one of its replies', async ({ page }) => {
  await page.goto('/music/12')
  await expect(scrollback(page)).toContainText('reply 2 <something> answers 2')
  // Every reply carries the number you would use.
  await expect(scrollback(page)).toContainText('1  marisol')
})

test('write takes more than one line, and the blank ones are paragraphs', async ({ page }) => {
  /*
   * The gap this fills was never length — the cap was already thousands of
   * characters. The prompt is a single-line input, so there was no way to type
   * a line break, and a long post had to be one unbroken block.
   *
   * The blank line is the whole feature and the thing that broke first: the
   * submit handler ignored an empty Enter, so paragraph breaks were swallowed
   * and the indicator said three lines when four had been typed. Found by
   * walking it, which is why this walk exists.
   */
  await withName(page)

  await type(page, 'write')
  await expect(scrollback(page)).toContainText('a line with just a dot on it ends the post')

  await type(page, 'the first paragraph')
  await type(page, '')
  await type(page, 'and the second, after a gap')

  // The indicator is the only thing saying that typing goes into a draft.
  // Three lines, the middle one blank — 19 + 1 + 0 + 1 + 27 characters. The
  // count is of lines typed, and a paragraph break is one of them.
  await expect(page.getByTestId('composing')).toContainText('3 lines')
  await expect(page.getByTestId('composing')).toContainText('a dot ends it')

  await type(page, '.')
  await expect(page.getByTestId('composing')).toHaveCount(0)

  // And it is an ordinary post at an ordinary address — not a second kind.
  await expect(scrollback(page)).toContainText('roommaker, just now')
})

test('what you write in the demo is there when you look again', async ({ page }) => {
  /*
   * `fixtureWriter` used to return an address and keep nothing, so everything
   * typed in the demo vanished the moment you looked again — and it invented
   * reply numbers from zero, so answering a thread with two replies in it
   * announced "reply 1". A visitor's first impression was the site forgetting
   * what they had just done and miscounting it on the way.
   *
   * CHANGING-IT's rule, for the fifth time: the fixture may be small, it may
   * not be a different shape. Nothing asserted it, which is why it stayed
   * broken through a comment that described the gap rather than closing it.
   */
  await page.goto('/music')
  await withName(page)

  await type(page, 'say a post nobody seeded')
  await type(page, 'look')
  // Anchored, because the echo of what was typed is in the scrollback too —
  // `toContainText` matched `ryan:music$ say a post nobody seeded` and passed
  // with the write removed, which is a test that proves the typing works.
  await expect(
    scrollback(page).locator('.line', { hasText: /^a post nobody seeded$/ }),
  ).toHaveCount(1)

  // And a reply is numbered from what the thread already has, not from one.
  await type(page, 'reply 12 the warped ones still play')
  await type(page, 'go 12')
  const thread = scrollback(page).locator('.line', { hasText: 'the warped ones still play' }).last()
  await expect(thread).toBeVisible()
  // Printed twice now — once at the end of the thread's tail when it lands,
  // once in the thread `go 12` shows — and numbered 3 both times, never 1.
  await expect(
    scrollback(page).locator('.line', { hasText: /^3 {2}\w+, just now$/ }).last(),
  ).toBeVisible()
  await expect(
    scrollback(page).locator('.line', { hasText: /^1 {2}\w+, just now$/ }),
  ).toHaveCount(0)
})

/*
 * The lobby preview of a multi-line post is asserted in lib/commands/write.test.ts
 * against `renderRoomList` directly rather than here, because the preview is a
 * function of one body and the walk would only re-prove the write.
 */
test('cancel throws a draft away and says so', async ({ page }) => {
  await withName(page)
  await type(page, 'write')
  await type(page, 'something i spent time on')
  await type(page, 'cancel')

  await expect(scrollback(page)).toContainText('thrown away')
  await expect(page.getByTestId('composing')).toHaveCount(0)

  // And the prompt is a prompt again, not still swallowing lines.
  await type(page, 'help')
  await expect(scrollback(page)).toContainText('from here you can type')
})
