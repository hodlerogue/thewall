import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/*
 * thewall is now typd, at typd.run.
 *
 * What a person sees says typd. What a browser or a database already holds
 * under the old name — storage keys, the notification tag, the contact address
 * until mail works at typd.run — stays, because renaming it would lose
 * people's settings or break mail. The old domain redirects, keeping the path
 * and the query, so anything already sent still lands.
 */

const ROOT = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

afterEach(() => vi.unstubAllEnvs())

describe('the old domain', () => {
  const toml = read('netlify.toml')
  const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)\s+force = (\w+)/g)].map(
    ([, from, to, status, force]) => ({ from, to, status, force }),
  )

  it('redirects every path on thewall.social and www, over http and https, to the same path on typd.run', () => {
    for (const from of [
      'https://thewall.social/*',
      'https://www.thewall.social/*',
      'http://thewall.social/*',
      'http://www.thewall.social/*',
    ]) {
      expect(rules, from).toContainEqual({ from, to: 'https://typd.run/:splat', status: '301', force: 'true' })
    }
  })

  it('never matches on the query, so Netlify carries it through', () => {
    // A rule with query conditions would drop `?token_hash=` and `?t=`.
    for (const rule of rules.filter((r) => r.from.includes('thewall.social'))) {
      expect(rule.from).not.toContain('?')
      expect(rule.to).not.toContain('?')
    }
  })
})

describe('the new domain is the default everywhere one is needed', () => {
  it('comes from one helper: NEXT_PUBLIC_SITE_URL, else typd.run', async () => {
    const { canonicalHost, canonicalOrigin } = await import('@/lib/seo/site')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
    expect(canonicalOrigin()).toBe('https://typd.run')
    expect(canonicalHost()).toBe('typd.run')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://staging.example.org/some/path')
    expect(canonicalOrigin()).toBe('https://staging.example.org')
    expect(canonicalHost()).toBe('staging.example.org')
  })

  it('in canonical URLs, the sitemap, robots and the preview cards, never written out', () => {
    expect(read('app/layout.tsx')).toContain('metadataBase: new URL(canonicalOrigin())')
    expect(read('app/sitemap.ts')).toContain('const site = canonicalOrigin()')
    expect(read('app/robots.ts')).toContain('const site = canonicalOrigin()')
    const card = read('lib/brand/og.tsx').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(card).toContain('{canonicalHost()}')
    expect(card).not.toMatch(/typd\.run|thewall\.social/)
  })

  it('draws the card, the home-screen icon and the manifest icons from one mark, with no block cursor anywhere', async () => {
    const mark = await import('@/lib/brand/mark')
    expect(mark.CARD_CURSOR).toBe(mark.MARK_CURSOR)
    expect(mark.MARK_CURSOR).toBe(mark.MARK_UNDERSCORE)
    for (const file of ['lib/brand/og.tsx', 'app/apple-icon.tsx', 'lib/brand/pngIcon.tsx']) {
      expect(read(file), file).toContain('markSvg(')
      expect(read(file), file).not.toMatch(/MARK_BLOCK|MARK_CHEVRON|<rect \$\{/)
    }
    expect(Object.keys(mark)).not.toContain('MARK_BLOCK')
  })

  it('in what a phone keeps on its home screen', async () => {
    const { default: manifest } = await import('@/app/manifest')
    expect(manifest().name).toBe('typd')
    expect(manifest().short_name).toBe('typd')
  })
})

describe('mail', () => {
  it('comes from typd at typd.run unless MAIL_FROM says otherwise', async () => {
    const { DEFAULT_MAIL_FROM, mailFrom } = await import('@/lib/auth/mail')
    expect(DEFAULT_MAIL_FROM).toBe('typd <key@typd.run>')
    vi.stubEnv('MAIL_FROM', '')
    expect(mailFrom()).toBe('typd <key@typd.run>')
    vi.stubEnv('MAIL_FROM', 'thewall <key@thewall.social>')
    expect(mailFrom()).toBe('thewall <key@thewall.social>')
  })

  it('names typd in the key’s subject and the digest', async () => {
    expect(read('lib/auth/mail.ts')).toContain("subject: 'your key to typd'")
    const { digestText } = await import('@/lib/auth/digest')
    expect(digestText({ name: 'r', email: 'r@x.org', unread: 2, token: 't' }, 'https://typd.run')).toContain('on typd.')
  })

  it('signs every email as typd, at the host its own links use', async () => {
    const { keyEmail } = await import('@/lib/auth/mail')
    const { digestText } = await import('@/lib/auth/digest')
    const key = keyEmail('https://typd.run/auth/callback?token_hash=x&type=magiclink', 'abc123').text
    const digest = digestText({ name: 'r', email: 'r@x.org', unread: 1, token: 't' }, 'https://typd.run')
    for (const text of [key, digest]) {
      expect(text).toContain('typd · typd.run')
      expect(text).toContain('run by promethean ventures llc. reply to this to reach a person.')
      // The old contact address is carried by reply-to, never printed.
      expect(text).not.toContain('thewall')
    }
    expect(key.split('\n')[0]).toBe('this signs you in to typd, and keeps your name yours.')
    // Before the move, the sign-off names the domain the links really use.
    expect(keyEmail('https://thewall.social/auth/callback?token_hash=x', null).text).toContain('typd · thewall.social')
  })

  it('keeps the contact address that already receives mail', async () => {
    const { CONTACT } = await import('@/lib/legal/documents')
    expect(CONTACT).toBe('hello@thewall.social')
  })
})

/**
 * Every string literal in shipped code, with comments removed, so a
 * user-facing "thewall" cannot creep back in. The allowed ones are
 * identifiers a browser or a database already holds, named one by one.
 */
describe('nothing a person sees still says thewall', () => {
  const ALLOWED = [
    'thewall.theme', // localStorage: renaming would lose everybody's theme
    'thewall.hints',
    'thewall.install.suggested',
    'thewall.alerts.asked',
    'thewall:', // the notification tag, never shown
    'hello@thewall.social', // CONTACT, until mail works at typd.run
    '/thewallopengraph.png', // a file name
    '[thewall]', // a server log prefix
  ]

  function files(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = join(dir, name)
      if (statSync(join(ROOT, path)).isDirectory()) files(path, out)
      else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
    }
    return out
  }

  it('in app, components, lib or the service worker', () => {
    const found: string[] = []
    for (const path of [...files('app'), ...files('components'), ...files('lib'), 'public/sw.js']) {
      const code = read(path)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
      for (const [literal] of code.matchAll(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g)) {
        if (!/thewall/i.test(literal)) continue
        if (ALLOWED.some((ok) => literal.includes(ok))) continue
        // The reserved-name list keeps the old name reserved, on purpose.
        if (path.endsWith('lib/auth/names.ts') && literal === "'thewall'") continue
        found.push(`${path}: ${literal}`)
      }
    }
    expect(found).toEqual([])
  })
})
