/**
 * thewall is typed, not pasted.
 *
 * Pasting a paragraph written somewhere else — by an assistant, most often — is
 * the one way a prompt stops being a conversation between people. So a paste
 * longer than a few words is refused, and the rest are let through: a name, a
 * code from an email, a link, an address. Those are why paste exists at all.
 *
 * The rule is about the paste as a whole. Forty characters covers a name, a
 * short phrase or a sign-in code; a single link or a single email address is
 * allowed at any length, because most links are longer than that and refusing
 * them would refuse the thing this is meant to keep. "No spaces" alone is not
 * the exemption: prose in Japanese or Chinese has none.
 *
 * Client-side, and a deterrent rather than a lock. Pasting forty characters at
 * a time, or posting through a script, still works; the server only sees the
 * words, and a "this was pasted" flag would come from the same browser it is
 * meant to check.
 */

export const PASTE_LIMIT = 40

export const PASTE_NOTICE = 'thewall is typed, not pasted. links and short bits still paste.'

const LINK = /^(https?:\/\/|www\.)\S+$/i
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function pasteAllowed(text: string): boolean {
  const pasted = text.trim()
  // Counted in characters a person sees, so an emoji is one, not two.
  if ([...pasted].length <= PASTE_LIMIT) return true
  return LINK.test(pasted) || ADDRESS.test(pasted)
}

/**
 * Which browser input events carry text that came from somewhere else.
 *
 * Dictation, autocorrect, predictive text and text replacement arrive as
 * `insertText` or `insertReplacementText` and are not on this list: they are
 * the keyboard, not the clipboard.
 */
export const FROM_ELSEWHERE: ReadonlySet<string> = new Set([
  'insertFromPaste',
  'insertFromPasteAsQuotation',
  'insertFromDrop',
])

/**
 * Wires the guard to one input, for every way pasted or dropped text arrives:
 * the `paste` event (desktop shortcuts, the iPhone callout), `drop`, and
 * `beforeinput` for a browser that inserts without firing either. Returns the
 * cleanup. `refused` is called once per refusal so the caller can say why.
 */
export function guardPaste(input: HTMLInputElement, refused: () => void): () => void {
  const refuse = (event: Event, text: string | null | undefined) => {
    if (text == null || pasteAllowed(text)) return
    event.preventDefault()
    refused()
  }

  const onPaste = (event: ClipboardEvent) => refuse(event, event.clipboardData?.getData('text/plain'))
  const onDrop = (event: DragEvent) => refuse(event, event.dataTransfer?.getData('text/plain'))
  const onBeforeInput = (event: InputEvent) => {
    if (!FROM_ELSEWHERE.has(event.inputType)) return
    refuse(event, event.data ?? event.dataTransfer?.getData('text/plain'))
  }

  input.addEventListener('paste', onPaste)
  input.addEventListener('drop', onDrop)
  input.addEventListener('beforeinput', onBeforeInput)
  return () => {
    input.removeEventListener('paste', onPaste)
    input.removeEventListener('drop', onDrop)
    input.removeEventListener('beforeinput', onBeforeInput)
  }
}
