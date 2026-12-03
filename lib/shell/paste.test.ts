import { describe, expect, it, vi } from 'vitest'
import { PASTE_LIMIT, PASTE_NOTICE, guardPaste, pasteAllowed } from '@/lib/shell/paste'

/*
 * Typed, not pasted: a paste longer than a few words is refused; a name, a
 * code, a link or an address is let through. The browser events are faked with
 * plain Events carrying what the real ones carry, since Node has no DOM.
 */

const PROSE = 'This is a thoughtful paragraph that an assistant wrote for me to post.'

describe('what may be pasted', () => {
  it('anything up to the limit', () => {
    expect(PASTE_LIMIT).toBe(40)
    expect(pasteAllowed('a'.repeat(40))).toBe(true)
    expect(pasteAllowed('marisol')).toBe(true)
    expect(pasteAllowed('123456')).toBe(true)
  })

  it('not prose past it', () => {
    expect(pasteAllowed('a'.repeat(41))).toBe(false)
    expect(pasteAllowed(PROSE)).toBe(false)
  })

  it('not prose without spaces, either', () => {
    // Japanese has none, so "no spaces" alone cannot be the exemption.
    expect(pasteAllowed('これはアシスタントが書いた長い文章で、私の代わりにここへ投稿するためのものです。とても長いです。')).toBe(false)
  })

  it('a link or an address at any length', () => {
    expect(pasteAllowed('https://example.org/a/very/long/path/that/goes/on/and/on?with=query&and=more')).toBe(true)
    expect(pasteAllowed('www.example.org/a/very/long/path/that/goes/on/and/on/and/on')).toBe(true)
    expect(pasteAllowed('firstname.lastname@a-rather-long-company-domain.example.org')).toBe(true)
  })

  it('but not a link with a paragraph around it', () => {
    expect(pasteAllowed(`https://example.org/x ${PROSE}`)).toBe(false)
  })

  it('counts what a person sees, and ignores the edges', () => {
    expect(pasteAllowed('🙂'.repeat(40))).toBe(true)
    expect(pasteAllowed(`   ${'a'.repeat(40)}\n`)).toBe(true)
  })

  it('says so in a line, in the site’s voice', () => {
    expect(PASTE_NOTICE).toBe('thewall is typed, not pasted. links and short bits still paste.')
    expect(PASTE_NOTICE).toBe(PASTE_NOTICE.toLowerCase())
  })
})

describe('the events it handles', () => {
  function input() {
    const target = new EventTarget() as unknown as HTMLInputElement
    const refused = vi.fn()
    const release = guardPaste(target, refused)
    const fire = (type: string, extra: Record<string, unknown>) => {
      const event = Object.assign(new Event(type, { cancelable: true }), extra)
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    return { fire, refused, release }
  }
  const clipboard = (text: string) => ({ getData: (kind: string) => (kind === 'text/plain' ? text : '') })

  it('refuses a long paste, and says so once per refusal', () => {
    const { fire, refused } = input()
    expect(fire('paste', { clipboardData: clipboard(PROSE) })).toBe(true)
    expect(refused).toHaveBeenCalledTimes(1)
  })

  it('lets a short paste through untouched', () => {
    const { fire, refused } = input()
    expect(fire('paste', { clipboardData: clipboard('go music/12') })).toBe(false)
    expect(refused).not.toHaveBeenCalled()
  })

  it('refuses long text dropped in', () => {
    const { fire } = input()
    expect(fire('drop', { dataTransfer: clipboard(PROSE) })).toBe(true)
    expect(fire('drop', { dataTransfer: clipboard('ryan') })).toBe(false)
  })

  it('refuses a paste or drop arriving only as beforeinput', () => {
    const { fire } = input()
    expect(fire('beforeinput', { inputType: 'insertFromPaste', data: PROSE })).toBe(true)
    expect(fire('beforeinput', { inputType: 'insertFromPasteAsQuotation', data: PROSE })).toBe(true)
    expect(fire('beforeinput', { inputType: 'insertFromDrop', data: null, dataTransfer: clipboard(PROSE) })).toBe(true)
    expect(fire('beforeinput', { inputType: 'insertFromPaste', data: 'short' })).toBe(false)
  })

  it('leaves dictation, autocorrect and typing alone, however long', () => {
    const { fire, refused } = input()
    expect(fire('beforeinput', { inputType: 'insertReplacementText', data: PROSE })).toBe(false)
    expect(fire('beforeinput', { inputType: 'insertText', data: PROSE })).toBe(false)
    expect(refused).not.toHaveBeenCalled()
  })

  it('stops listening when released', () => {
    const { fire, refused, release } = input()
    release()
    expect(fire('paste', { clipboardData: clipboard(PROSE) })).toBe(false)
    expect(refused).not.toHaveBeenCalled()
  })
})
