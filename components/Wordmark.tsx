import { WORDMARK } from '@/lib/marketing/landing'

/**
 * `>_ typd`, as the heading at the top of a page that is about the site itself.
 *
 * A real h1 whose text is the name, so it can be selected and a screen reader
 * says "typd". The `>_` is the mark, drawn in type rather than as an image, and
 * hidden from assistive technology so it is not read out as "greater than
 * underscore". See `.wordmark` in globals.css for why it is allowed to be big.
 */
export function Wordmark() {
  return (
    <h1 className="wordmark">
      <span className="wordmark-mark" aria-hidden="true">
        &gt;_
      </span>{' '}
      {WORDMARK}
    </h1>
  )
}
