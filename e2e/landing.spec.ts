import { expect, test, type Page } from '@playwright/test'
import { DEMO_QUIET, DEMO_REPLIES, DEMO_TURNS, HEADLINE } from '@/lib/marketing/landing'

/**
 * /hello — the page you send somebody who has not seen this before.
 *
 * Walked on the phone project, because a landing page that only works at
 * 1280px is a landing page for nobody: §8 makes mobile the kill condition, and
 * a link pasted into a group chat is opened on a phone almost every time.
 *
 * Two things here are guards rather than checks. The demo running the real
 * registry is the entire justification for the component existing, so it is
 * asserted rather than eyeballed. And the samples' colours are asserted
 * because they were wrong once already: `.proof p` matched every `.line`
 * inside a sample — one class more specific than `.line-accent` — and flattened
 * every tone to the same colour, which looks like a slightly dull page rather
 * than like a bug.
 */

const pane = (page: Page) => page.getByTestId('demo-pane')
const input = (page: Page) => page.getByTestId('demo-input')
const label = (page: Page) => page.getByTestId('demo-label')

test('says what this is, in the HTML, before any script runs', async ({ page }) => {
  await page.route('**/*.js', (route) => route.abort())
  await page.goto('/hello')

  await expect(page.getByRole('heading', { level: 1 })).toContainText(HEADLINE)
  await expect(page.getByRole('link', { name: /open the prompt/ }).first()).toBeVisible()
  // The demo frame is not empty without its JavaScript: the lobby listing is
  // rendered on the server and stands in until the live one replaces it.
  await expect(pane(page)).toContainText('music')

  // The headline is short enough to leave the explaining to the demo, so the
  // words a search result needs live in the description instead.
  const html = await page.content()
  expect(html).toMatch(/<meta name="description" content="[^"]*command prompt/)
})

test('shows the working prompt before it offers a way out', async ({ page }) => {
  /*
   * The thing that was wrong with the first version of this page.
   *
   * The demo was the eighth thing on it — wordmark, headline, rule, five lines
   * of subhead and two buttons, one of them a way off the page, before the
   * working copy of the product appeared below the fold on a phone. Order is
   * the whole argument here: the reason to stay has to come before the exit.
   */
  await page.goto('/hello')

  const frame = await page.locator('.demo').boundingBox()
  const cta = await page.getByRole('link', { name: /open the prompt/ }).first().boundingBox()
  expect(frame!.y).toBeLessThan(cta!.y)

  // And it is on the first screen rather than under it.
  const fold = page.viewportSize()!.height
  expect(frame!.y).toBeLessThan(fold * 0.45)
})

test('says, under the last way in, that install is how you get push notifications', async ({ page }) => {
  await page.goto('/hello')
  const note = page.locator('.landing-install')
  await expect(note).toContainText('Type install at the prompt')
  await expect(note).toContainText('Push notifications work in the browser on Android and computers — type notify push on.')
  await expect(note).toContainText('On an iPhone, add typd to the home screen first, open it from there, sign in with login, then type notify push on.')
  // After the last "open the prompt", and nowhere near the hero.
  const buttons = page.getByRole('link', { name: /open the prompt/ })
  const last = (await buttons.last().boundingBox())!
  const box = (await note.boundingBox())!
  // With room to breathe: the button row has no margin of its own below it.
  expect(box.y - (last.y + last.height)).toBeGreaterThanOrEqual(12)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('has one h1, and it is the pitch', async ({ page }) => {
  await page.goto('/hello')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
})

test('the demo walks itself into a conversation', async ({ page }) => {
  await page.goto('/hello')

  // The script is `go music`, `go 12`, `who` — run through the real runner, so
  // this is the site's own output arriving, not a transcript being replayed.
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })
  await expect(pane(page)).toContainText('found my dad’s records')
  await expect(pane(page)).toContainText('marisol')
})

test('a chip inserts and never runs, and enter is what runs it', async ({ page }) => {
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  /*
   * §3.6 and §9 — the line between a real interface and a terminal costume. A
   * page selling this one is the last place to blur it, so the chip puts the
   * word at the prompt and stops.
   */
  await page.getByRole('button', { name: /^leave/ }).click()
  await expect(input(page)).toHaveValue('leave')
  await expect(label(page)).toHaveText('guest:music/12$')

  await input(page).press('Enter')
  await expect(label(page)).toHaveText('guest:music$')
  await expect(input(page)).toHaveValue('')
})

test('the demo draws a line exactly the way the site draws it', async ({ page, context }) => {
  /*
   * The reported bug, as an assertion: "even something as simple as saying
   * something looks different here than the real site."
   *
   * It did. The demo had its own copy of the line markup, and the copy ignored
   * `prefix` — so the echo of a contribution rendered flat instead of a dim
   * `guest:music$ say ` in front of a bright sentence, which is the one piece
   * of typography this product spends anything on. Addresses were text rather
   * than buttons, and blank lines collapsed.
   *
   * Both now go through `components/Scrollback.tsx`, so this compares the HTML
   * rather than trusting that they do — a second renderer would pass any test
   * that only looked at one of them.
   */
  const said = 'say warped is the whole point'
  const tail = (selector: string) => (target: typeof page) =>
    target.evaluate(
      (sel) =>
        [...document.querySelectorAll(`${sel} .line`)]
          // The echo, then the three lines the name question prints.
          .slice(-4)
          .map((line) => line.outerHTML)
          .join('\n'),
      selector,
    )

  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })
  await input(page).fill('leave')
  await input(page).press('Enter')
  await expect(label(page)).toHaveText('guest:music$')
  await input(page).fill(said)
  await input(page).press('Enter')
  await expect(pane(page)).toContainText('what do you want to be called?')
  const fromDemo = await tail('.demo-pane')(page)

  const site = await context.newPage()
  await site.goto('/music')
  await site.getByTestId('prompt-input').fill(said)
  await site.getByTestId('prompt-input').press('Enter')
  await expect(site.getByTestId('scrollback')).toContainText('what do you want to be called?')
  const fromSite = await tail('.scrollback')(site)

  expect(fromDemo).toBe(fromSite)
  // And it is the markup that carries the meaning, not just any markup.
  expect(fromDemo).toContain('line-prefix')
  expect(fromDemo).toContain('line-typed')
})

test('typing into it works, and the site answers', async ({ page }) => {
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  await input(page).fill('help')
  await input(page).press('Enter')
  // `help` lists what you can type from where you are standing — generated
  // from the registry, so this is the real one or nothing.
  await expect(pane(page)).toContainText('go — ')
})

test('somebody answers you once you have a name, and it is really in the room', async ({
  page,
}) => {
  /*
   * The demo's last act used to be your own sentence landing in silence, which
   * is the one thing a social site cannot demonstrate that way.
   *
   * The reply is written, not generated — see lib/marketing/landing.ts — so
   * what is asserted here is the mechanism: somebody who is not you says
   * something, a beat later, and it is a real row in the room rather than a
   * line printed at you. `look` afterwards is the difference.
   */
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  const type = async (text: string) => {
    await input(page).fill(text)
    await input(page).press('Enter')
  }

  await type('leave')
  await type('say warped is the whole point')
  await type('ryan')
  await type('ryan@example.com')
  await expect(label(page)).toHaveText('ryan:music$')

  /*
   * The reply's own words, not "a name appeared".
   *
   * The first version of this waited for /jameson|marisol|.../ and passed
   * without a reply ever arriving — every one of those names is already in the
   * room listing printed above. A test that cannot fail is worse than none.
   */
  const first = DEMO_REPLIES.music[0]
  await expect(pane(page)).toContainText(first, { timeout: 10_000 })

  // And it is in the room rather than printed at you, which is the difference
  // between a demo and an animation.
  await type('look')
  await expect(pane(page)).toContainText('1 reply')
})

test('answers everything you say, even said one after another', async ({ page }) => {
  /*
   * The answers used to cancel each other. Each one was a single timer that
   * the next reply cleared, so saying two things inside the delay dropped the
   * first person entirely — while the turn it cost was already spent. Measured
   * at four sentences and two answers, with the closing line never printed:
   * the exact silence the feature exists to prevent, reintroduced by it.
   */
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  const type = async (text: string) => {
    await input(page).fill(text)
    await input(page).press('Enter')
  }

  await type('leave')
  await type('say one')
  await type('ryan')
  await type('ryan@example.com')
  await expect(label(page)).toHaveText('ryan:music$')

  // Three more with no pause between them — well inside the answer delay.
  await type('say two')
  await type('say three')
  await type('say four')

  // Every one of them gets an answer, not just the last.
  for (const reply of DEMO_REPLIES.music.slice(0, 4)) {
    await expect(pane(page)).toContainText(reply, { timeout: 15_000 })
  }
})

test('it runs out of people, and says that is the demo rather than the room', async ({ page }) => {
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  const type = async (text: string) => {
    await input(page).fill(text)
    await input(page).press('Enter')
  }

  await type('leave')
  await type('say one')
  await type('ryan')
  await type('ryan@example.com')
  await expect(label(page)).toHaveText('ryan:music$')

  // Five turns, and the fifth is the last. Said out loud, because a room that
  // simply stops answering reads as the site being broken.
  for (let turn = 2; turn <= DEMO_TURNS; turn += 1) {
    await expect(pane(page)).toContainText(DEMO_REPLIES.music[turn - 2], { timeout: 10_000 })
    await type(`say ${turn}`)
  }
  await expect(pane(page)).toContainText(DEMO_QUIET, { timeout: 15_000 })

  // And it stays run out. Nobody arrives for a sixth, and it does not say so
  // twice — a line that repeats reads as a loop rather than an ending.
  await type('say once more')
  await page.waitForTimeout(3000)
  const after = await pane(page).innerText()
  expect(after.split(DEMO_QUIET).length - 1).toBe(1)
})

test('the samples are pictures of the interface, in its own colours', async ({ page }) => {
  await page.goto('/hello')

  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
  )
  const tones = await page.evaluate(() =>
    [...document.querySelectorAll('.proof-sample .line')].map((line) => ({
      cls: line.className,
      color: getComputedStyle(line).color,
    })),
  )

  const accented = tones.filter((line) => line.cls.includes('line-accent'))
  const faint = tones.filter((line) => line.cls.includes('line-faint'))
  expect(accented.length).toBeGreaterThan(0)
  expect(faint.length).toBeGreaterThan(0)

  const hex = (rgb: string) =>
    `#${(rgb.match(/\d+/g) ?? [])
      .slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')}`

  for (const line of accented) expect(hex(line.color)).toBe(accent.toLowerCase())
  // And the tones are actually different from each other, which is the thing
  // that was broken: every line rendered the same colour and still "had" a
  // class saying otherwise.
  expect(new Set(tones.map((line) => line.color)).size).toBeGreaterThan(2)
})

test('the link section shows a card the site drew, and it is really a card', async ({
  page,
  request,
}) => {
  /*
   * This section showed the poster and claimed it was what a link previews as.
   * The poster is drawn art — reported as "that image was generated by image
   * generation, it's not an accurate depiction of what a link to a room would
   * look like" — so the picture here is the card route itself, and the route is
   * fetched to check it answers with a real one.
   */
  await page.goto('/hello')
  const shot = page.locator('.landing-shot')
  await expect(shot).toHaveAttribute('src', /\/opengraph-image$/)
  await expect(shot).toHaveAttribute('alt', /share card/i)

  const card = await request.get((await shot.getAttribute('src'))!)
  expect(card.status()).toBe(200)
  expect(card.headers()['content-type']).toContain('image/png')
  expect((await card.body()).length).toBeGreaterThan(10_000)
})

test('the poster is at the end, claiming nothing', async ({ page }) => {
  await page.goto('/hello')
  const poster = page.locator('.landing-poster')
  await expect(poster).toHaveAttribute('src', '/thewallopengraph.png')
  await expect(poster).toHaveAttribute('alt', /illustrat/i)
  // It is below the section that makes the claim, not inside it.
  await expect(page.locator('.landing-card .landing-poster')).toHaveCount(0)
})

test('the link previews as the card, and the card is really there', async ({ page, request }) => {
  /*
   * The tag this page is most likely to lose.
   *
   * Declaring `openGraph` on a page replaces the layout's, and with it the
   * image Next attaches from the file convention — which is how `/hello` first
   * shipped with no `og:image` at all, no warning anywhere, and nothing to
   * notice it on but somebody else's timeline. So the whole set is asserted,
   * and the URL is followed rather than trusted.
   */
  const response = await page.goto('/hello')
  const html = (await response?.text()) ?? ''

  const tag = (property: string) =>
    html.match(new RegExp(`<meta property="${property}" content="([^"]*)"`))?.[1]

  expect(tag('og:image')).toBeTruthy()
  expect(tag('og:image:width')).toBe('1200')
  expect(tag('og:image:height')).toBe('630')
  // Present, and long enough to be a description rather than a filename.
  expect((tag('og:image:alt') ?? '').length).toBeGreaterThan(60)
  // Deliberately absent everywhere: without it, `?v=2` is enough to make X
  // fetch a card again rather than serve the one it cached a week ago.
  expect(tag('og:url')).toBeUndefined()

  const image = await request.get(new URL(tag('og:image')!).pathname)
  expect(image.status()).toBe(200)
  expect((await image.body()).length).toBeGreaterThan(20_000)
})

test('nothing runs off the side of a phone', async ({ page }) => {
  await page.goto('/hello')
  await expect(label(page)).toHaveText('guest:music/12$', { timeout: 20_000 })

  const overflowing = await page.evaluate(() => {
    const width = document.documentElement.clientWidth

    /*
     * Anything inside something that scrolls sideways is allowed past the edge
     * — that is what a scroller is for, and the palette in the demo is the
     * product's own, mask and all. What is being caught here is a *page* that
     * is wider than the phone: prose that will not wrap, an image without a
     * max-width, a frame with padding it cannot afford.
     */
    const scrolls = (el: Element) => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        const overflow = getComputedStyle(at).overflowX
        if (overflow === 'auto' || overflow === 'scroll') return true
      }
      return false
    }

    return [...document.querySelectorAll('.landing *')]
      .filter((el) => el.getBoundingClientRect().right > width + 1 && !scrolls(el))
      .map((el) => el.className || el.tagName)
      .slice(0, 5)
  })
  expect(overflowing).toEqual([])
})

test('the way out is the product, not a signup', async ({ page }) => {
  await page.goto('/hello')
  await page.getByRole('link', { name: /open the prompt/ }).first().click()
  await expect(page).toHaveURL(/\/lobby$/)
})

test('it survives a theme somebody else chose', async ({ page }) => {
  // Nothing on this page may hard-code a colour: the tokens are the contract,
  // and `themes.test.ts` measures those. Black is the furthest palette from
  // the default warm one.
  await page.goto('/hello')
  await page.evaluate(() => {
    localStorage.setItem('thewall.theme', 'black')
  })
  await page.reload()

  const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(ground).toBe('rgb(0, 0, 0)')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})
