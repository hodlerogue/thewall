import { digestSubject } from '@/lib/auth/digest'

/**
 * What an alert says: who answered, and where. Never what.
 *
 * It said "one reply is waiting" and nothing else, and on a phone that was
 * tested that was not enough to decide whether to look. So it names the people
 * and the thread — "wallqa replied in poker/11" — and leaves the words out. An
 * alert can be read off a locked phone by anybody holding it, and one complete
 * enough to read instead of visiting would replace the place.
 */
export interface Alert {
  title: string
  body: string
  /** One per thread: a newer alert for the same thread replaces the old one. */
  tag: string
  /** Where tapping it goes. Always a path on this site. */
  url: string
}

export interface Announced {
  room: string
  postNo: number
  unread: number
  /** Newest first, each once. Absent before 20261201000000. */
  authors?: readonly string[] | null
  /** Every one of them answered your reply rather than your post. */
  onYourReply?: boolean | null
}

/**
 * "wallqa", "wallqa and tuck", "wallqa and 2 others".
 *
 * Two names fit; three do not on a lock screen, and the newest is the one
 * that set it off.
 */
export function whoAnswered(authors: readonly string[]): string {
  if (authors.length === 1) return authors[0]
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`
  return `${authors[0]} and ${authors.length - 1} others`
}

export function alertFor(what: Announced): Alert {
  const where = `${what.room}/${what.postNo}`
  return {
    title: 'thewall',
    body: what.authors?.length
      ? `${whoAnswered(what.authors)} ${what.onYourReply ? 'answered your reply' : 'replied'} in ${where}`
      : // A database without 20261201000000 does not say who.
        digestSubject(Math.max(1, what.unread)),
    tag: `thewall:${where}`,
    url: `/${where}`,
  }
}
