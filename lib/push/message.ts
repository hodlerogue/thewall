import { digestSubject } from '@/lib/auth/digest'

/**
 * What an alert says. Nothing about what was said or who said it: it can be
 * read off a locked phone by anybody holding it, and an alert complete enough
 * to read instead of visiting would replace the place.
 */
export interface Alert {
  title: string
  /** The same words as the daily email's subject, so the two never disagree. */
  body: string
  /** One per thread: a newer alert for the same thread replaces the old one. */
  tag: string
  /** Where tapping it goes. Always a path on this site. */
  url: string
}

export function alertFor(room: string, postNo: number, unread: number): Alert {
  return {
    title: 'thewall',
    body: digestSubject(Math.max(1, unread)),
    tag: `thewall:${room}/${postNo}`,
    url: `/${room}/${postNo}`,
  }
}
