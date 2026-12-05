import { expect, test, type Page } from '@playwright/test'

/*
 * The `>_ typd` wordmark at the top of /about and the unsubscribe page: large
 * enough to see, a real heading named "typd", and the only thing on the page
 * that is not 15px. Checked at 390px, the narrowest phone that matters.
 */

const px = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

test.use({ viewport: { width: 390, height: 844 } })

for (const path of ['/about', '/unsubscribe?t=00000000-0000-4000-8000-000000000000']) {
  test(`${path.split('?')[0]} opens with the wordmark, a heading named typd`, async ({ page }) => {
    await page.goto(path)
    const heading = page.getByRole('heading', { level: 1, name: 'typd' })
    await expect(heading).toBeVisible()
    expect(await px(page, 'h1.wordmark')).toBeGreaterThanOrEqual(40)
    // Nothing runs off the side of a phone.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    const box = await heading.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  })
}

test('/about keeps everything past the wordmark at the one size', async ({ page }) => {
  await page.goto('/about')
  await expect(page.locator('.document-meta').first()).toHaveText('a social site that is entirely a command prompt')
  expect(await px(page, '.document h2')).toBe(15)
  expect(await px(page, '.document p')).toBe(15)
})

for (const [label, width, height, least] of [
  ['390', 390, 844, 36],
  ['a desktop', 1280, 800, 56],
] as const) {
  test(`/hello’s logo is large, under the headline’s size, and clear of it, at ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/hello')
    const mark = await px(page, '.landing-mark')
    const headline = await px(page, '.landing-headline')
    expect(mark).toBeGreaterThanOrEqual(least)
    // A clear step under the headline, so it reads as a logo over a sentence.
    expect(mark).toBeLessThanOrEqual(headline * 0.9)
    // The headline is the hero: 46.8px at 390, 64px on a desktop.
    expect(headline).toBeGreaterThanOrEqual(width === 390 ? 46 : 64)
    await expect(page.locator('.landing-mark')).toContainText('typd')
    // On one line, above the headline, with a gap between them.
    const logo = (await page.locator('.landing-mark').boundingBox())!
    const head = (await page.locator('.landing-headline').boundingBox())!
    expect(logo.height).toBeLessThan(mark * 1.6)
    expect(head.y - (logo.y + logo.height)).toBeGreaterThanOrEqual(14)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
}
