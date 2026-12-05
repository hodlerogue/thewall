/**
 * Every email the site sends, rendered to files you can open and screenshot.
 *
 *   npx vite-node -c vitest.config.ts scripts/preview-emails.ts [out-dir] [site-url]
 *
 * Defaults: /workspace/typd-mockups/email-previews and https://typd.run. Each
 * email becomes <name>.txt (headers, a blank line, the body exactly as sent)
 * and <name>.html (the same, laid out for a screenshot). The bodies come from
 * the functions that build the real email, so this cannot show anything the
 * site would not send. Nothing is sent, and no keys or tokens are real.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digestSubject, digestText, unsubscribeUrl } from '@/lib/auth/digest'
import { keyEmail, mailFrom } from '@/lib/auth/mail'
import { CONTACT } from '@/lib/legal/documents'

const out = process.argv[2] ?? '/workspace/typd-mockups/email-previews'
const site = (process.argv[3] ?? 'https://typd.run').replace(/\/$/, '')
const key = `${site}/auth/callback?token_hash=pkce_example0000&type=magiclink`
const token = '00000000-0000-4000-8000-000000000000'

interface Preview {
  name: string
  why: string
  headers: Record<string, string>
  text: string
}

const base = { From: mailFrom(), To: 'ryan@example.org', 'Reply-To': CONTACT }

const previews: Preview[] = [
  {
    name: 'key',
    why: 'signup, login and resend — the usual case, with the six-character code',
    headers: { ...base, Subject: keyEmail(key, 'k3y9xq').subject },
    text: keyEmail(key, 'k3y9xq').text,
  },
  {
    name: 'key-link-only',
    why: 'the same email when the provider did not mint a code',
    headers: { ...base, Subject: keyEmail(key, null).subject },
    text: keyEmail(key, null).text,
  },
  ...[1, 4].map((unread) => ({
    name: `digest-${unread === 1 ? 'one' : 'several'}`,
    why: 'the daily summary, on a day somebody answered you',
    headers: {
      ...base,
      Subject: digestSubject(unread),
      'List-Unsubscribe': `<${unsubscribeUrl(site, token)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    text: digestText({ name: 'ryan', email: 'ryan@example.org', unread, token }, site),
  })),
]

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const linkify = (s: string) => escape(s).replace(/https?:\/\/\S+/g, (url) => `<a href="${url}">${url}</a>`)

mkdirSync(out, { recursive: true })
for (const p of previews) {
  const head = Object.entries(p.headers).map(([k, v]) => `${k}: ${v}`).join('\n')
  writeFileSync(join(out, `${p.name}.txt`), `${head}\n\n${p.text}\n`)
  writeFileSync(
    join(out, `${p.name}.html`),
    `<!doctype html><meta charset="utf-8"><title>${escape(p.headers.Subject)}</title>
<style>body{margin:0;background:#f4f4f5;font:15px/1.5 -apple-system,system-ui,sans-serif;color:#18181b}
.mail{max-width:640px;margin:24px auto;background:#fff;border:1px solid #e4e4e7;border-radius:10px;overflow:hidden}
.head{padding:16px 20px;border-bottom:1px solid #e4e4e7;font-size:13px;color:#52525b}.head b{color:#18181b;font-size:17px;display:block;margin-bottom:6px}
.body{padding:20px;white-space:pre-wrap;word-break:break-word}.why{max-width:640px;margin:12px auto;color:#71717a;font-size:12px}</style>
<div class="why">${escape(p.why)} · plain text, as sent</div>
<div class="mail"><div class="head"><b>${escape(p.headers.Subject)}</b>${Object.entries(p.headers)
      .filter(([k]) => k !== 'Subject')
      .map(([k, v]) => `${escape(k)}: ${escape(v)}`)
      .join('<br>')}</div><div class="body">${linkify(p.text)}</div></div>\n`,
  )
}
console.log(`wrote ${previews.length} emails to ${out}: ${previews.map((p) => p.name).join(', ')}`)
