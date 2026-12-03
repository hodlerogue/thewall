import { expect, test, type Page } from '@playwright/test'

/*
 * thewall is typed, not pasted: a paste longer than a few words is refused
 * with one line saying so, and a name, a code, a link or an address goes in.
 * Real pastes use the system clipboard; the events a browser may send instead
 * (beforeinput, drop) are dispatched on the real input to prove they are heard.
 */

const NOTICE = 'thewall is typed, not pasted. links and short bits still paste.'
const PROSE = 'This is a thoughtful paragraph that an assistant wrote for me to post.'

const prompt = (page: Page) => page.getByTestId('prompt-input')
const scrollback = (page: Page) => page.getByTestId('scrollback')

async function paste(page: Page, text: string) {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text)
  await prompt(page).focus()
  await page.keyboard.press('ControlOrMeta+V')
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/music')
  await prompt(page).waitFor()
})

test('a long paste puts nothing in, and says why once', async ({ page }) => {
  await paste(page, PROSE)
  await expect(prompt(page)).toHaveValue('')
  await expect(scrollback(page)).toContainText(NOTICE)
  await paste(page, PROSE)
  await expect(scrollback(page).locator('.line', { hasText: NOTICE })).toHaveCount(1)
})

test('a short paste goes in', async ({ page }) => {
  await paste(page, 'go music/12')
  await expect(prompt(page)).toHaveValue('go music/12')
  await expect(scrollback(page)).not.toContainText(NOTICE)
})

test('a long link goes in', async ({ page }) => {
  const link = 'https://example.org/a/very/long/path/that/goes/on/and/on?with=query'
  await paste(page, link)
  await expect(prompt(page)).toHaveValue(link)
})

test('a drop or a paste that arrives only as beforeinput is refused too', async ({ page }) => {
  const refused = await page.getByTestId('prompt-input').evaluate((el, prose) => {
    const drop = new DataTransfer()
    drop.setData('text/plain', prose)
    const dropped = new DragEvent('drop', { dataTransfer: drop, cancelable: true, bubbles: true })
    el.dispatchEvent(dropped)
    const pasted = new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: prose, cancelable: true, bubbles: true })
    el.dispatchEvent(pasted)
    return [dropped.defaultPrevented, pasted.defaultPrevented]
  }, PROSE)
  expect(refused).toEqual([true, true])
  await expect(scrollback(page)).toContainText(NOTICE)
})

test('dictation and autocorrect are not pastes', async ({ page }) => {
  const prevented = await page.getByTestId('prompt-input').evaluate((el, prose) => {
    const replaced = new InputEvent('beforeinput', { inputType: 'insertReplacementText', data: prose, cancelable: true, bubbles: true })
    el.dispatchEvent(replaced)
    const typed = new InputEvent('beforeinput', { inputType: 'insertText', data: prose, cancelable: true, bubbles: true })
    el.dispatchEvent(typed)
    return [replaced.defaultPrevented, typed.defaultPrevented]
  }, PROSE)
  expect(prevented).toEqual([false, false])
  await expect(scrollback(page)).not.toContainText(NOTICE)
})

test('the demo on the front page holds to the same rule', async ({ page }) => {
  await page.goto('/hello')
  const demo = page.getByTestId('demo-input')
  await demo.waitFor()
  const prevented = await demo.evaluate((el, prose) => {
    const data = new DataTransfer()
    data.setData('text/plain', prose)
    const event = new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true })
    el.dispatchEvent(event)
    return event.defaultPrevented
  }, PROSE)
  expect(prevented).toBe(true)
  await expect(page.getByTestId('demo-pane')).toContainText(NOTICE)
})
