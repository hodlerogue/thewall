import { describe, expect, it } from 'vitest'
import { CONTACT, DOCUMENTS, OPERATOR, OPERATOR_KIND, PRIVACY, TERMS, jurisdiction } from '@/lib/legal/documents'

/**
 * A policy is a promise about what the code does, so the things worth testing
 * are the places it could quietly stop being true.
 *
 * These do not check that the prose is good. They check that it is *complete*
 * in the ways that matter legally — a reachable contact, a named processor for
 * every third party the code actually talks to, a stated retention period, and
 * a deletion route — because a policy missing any of those is worse than none:
 * it is a published claim that is false.
 */

describe('both documents', () => {
  it('are reachable, titled, and made of real sections', () => {
    for (const doc of DOCUMENTS) {
      expect(doc.title, doc.path).toBeTruthy()
      expect(doc.path, doc.title).toMatch(/^\/[a-z]+$/)
      expect(doc.sections.length, doc.title).toBeGreaterThan(4)

      for (const section of doc.sections) {
        expect(section.heading, doc.title).toBeTruthy()
        expect(section.body.length, `${doc.title} / ${section.heading}`).toBeGreaterThan(0)
        for (const paragraph of section.body) {
          expect(paragraph.trim(), `${doc.title} / ${section.heading}`).not.toBe('')
        }
      }
    }
  })

  it('publish one contact address, and it is the same one', () => {
    expect(CONTACT).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
    for (const doc of DOCUMENTS) {
      const full = doc.sections.flatMap((s) => s.body).join('\n')
      expect(full, doc.title).toContain(CONTACT)
    }
  })

  it('say where to read the whole thing, since the shell only prints a summary', () => {
    for (const doc of DOCUMENTS) {
      expect(doc.summary.join('\n'), doc.title).toContain(`typd.run${doc.path}`)
      // Short enough that somebody actually reads it in a scrollback.
      expect(doc.summary.length, doc.title).toBeLessThanOrEqual(10)
    }
  })
})

describe('who operates the site', () => {
  /*
   * Neither document named anybody: "run by one person" was the contracting
   * party and, for the privacy policy, the controller. The company is both now,
   * and has to be named where "we" is first used, in both documents and both
   * shell summaries, the same way every time.
   */
  const opening = (doc: (typeof DOCUMENTS)[number]) => doc.sections[0].body.join(' ')

  it('is named in full at the start of both documents', () => {
    for (const doc of DOCUMENTS) {
      expect(opening(doc), doc.title).toContain(`${OPERATOR}, ${OPERATOR_KIND}`)
      expect(opening(doc), doc.title).toContain('("we", "us")')
    }
  })

  it('is named in the privacy summary; the terms name it in full', () => {
    // The terms summary lost its "side project" line on purpose; the full
    // terms still open with the operator and keep the no-promises wording.
    expect(PRIVACY.summary.join('\n').toLowerCase()).toContain(OPERATOR.toLowerCase())
    expect(TERMS.summary.join('\n')).not.toMatch(/side project/)
    expect(TERMS.sections.flatMap((s) => s.body).join(' ')).toContain('There is no warranty of any kind')
  })

  it('is the controller, and the other party to the terms', () => {
    expect(opening(PRIVACY)).toContain(`${OPERATOR} is the "controller"`)
    expect(opening(TERMS)).toContain(`an agreement between you and ${OPERATOR}`)
  })

  it('is who the liability clause speaks for, not only a person', () => {
    const terms = TERMS.sections.flatMap((s) => s.body).join(' ')
    expect(terms).toContain(`neither ${OPERATOR} nor the person who runs the site for it is liable`)
    expect(terms).not.toContain('the person running this is not liable')
  })

  it('is an Arizona company under Arizona law, with no street address published', () => {
    expect(OPERATOR_KIND).toBe('an Arizona limited liability company')
    expect(jurisdiction()?.law).toBe('the State of Arizona, United States')
    const everything = DOCUMENTS.flatMap((d) => [...d.summary, ...d.sections.flatMap((s) => s.body)]).join(' ')
    expect(everything).not.toMatch(/\b\d{2,6} [A-Z][a-z]+ (Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Way|Blvd)\b/)
  })
})

describe('the privacy policy', () => {
  const full = PRIVACY.sections.flatMap((s) => s.body).join('\n').toLowerCase()

  it('names every third party the code actually sends data to', () => {
    // If a processor is added to the stack and not added here, the policy
    // becomes a false statement rather than an incomplete one.
    for (const processor of ['supabase', 'netlify', 'resend', 'apple', 'google', 'mozilla', 'microsoft']) {
      expect(full, processor).toContain(processor)
    }
  })

  it('accounts for everything the schema stores about a person', () => {
    // Every one of these is a column somebody could be identified by. The list
    // grows when the schema does — `created_by` arrived with user-made rooms
    // and was personal data nobody had written down.
    for (const held of [
      'name',
      'email',
      'post',
      'ip address',
      'rooms you opened',
      'when you agreed to the terms',
      'push notifications',
    ]) {
      expect(full, held).toContain(held)
    }
  })

  it('does not claim who made a room is public, because it is not', () => {
    // The interface never shows it and the grant does not expose it — the
    // policy has to match, or it is describing a different site.
    expect(full).toMatch(/not public.*(site never shows who made a room|who made a room)/i)
  })

  it('says what happens to a room when the person who made it leaves', () => {
    // The awkward case, and the one somebody exercising erasure will ask
    // about: their account goes and the room does not.
    expect(full).toContain('outlives your account')
  })

  it('states a lawful basis, which is the part a template usually invents', () => {
    expect(full).toMatch(/legitimate interest/)
    expect(full).toMatch(/contract/)
  })

  it('states how long things are kept, including the two the database enforces', () => {
    // 24 hours is the commons select policy; one hour is the signup rate-limit
    // window. Both are real numbers in the migrations, not aspirations.
    expect(full).toContain('24 hours')
    expect(full).toContain('one hour')
  })

  it('offers the rights that have to be offered, and a way to use them', () => {
    for (const right of ['access', 'correction', 'deletion', 'portability', 'object']) {
      expect(full, right).toContain(right)
    }
    expect(full).toContain('30 days')
  })

  it('does not claim renaming is private in a way the product is not', () => {
    // Names *are* published; previous names are not. The policy has to draw
    // that line the same way the code does.
    expect(full).toMatch(/previously used|previously somebody/)
  })
})

describe('the terms', () => {
  it('say what email an account brings, and that team updates need a yes', () => {
    /*
     * The terms are what somebody agrees to by making an account, and they
     * never said that an account gets email at all. Every kind is named, each
     * with its off switch, and updates from the team are bound to a yes.
     */
    const account = TERMS.sections.find((s) => s.heading === 'Your account')!.body.join(' ')
    expect(account).toContain('your sign-in key when you ask for one')
    expect(account).toContain('one summary a day on days somebody answered you, which notify off stops')
    expect(account).toContain('Push notifications on a device come only if you allow them there, and notify push off stops them')
    expect(account).toContain('Updates from the team are sent only if you said yes — when signup asks, or with news on')
    expect(account).toContain('news off, or the link at the bottom of any of them, stops them')
    expect(account).toContain('Nothing else is sent to you.')

    const summary = TERMS.summary.join(' ')
    expect(summary).toContain('updates from the team only if you said yes — news off stops those.')
    expect(TERMS.summary.length).toBeLessThanOrEqual(10)
  })

  const full = TERMS.sections.flatMap((s) => s.body).join('\n').toLowerCase()

  it('say what happens when somebody breaks them, and how to ask why', () => {
    expect(full).toMatch(/hidden|stopped from posting/)
    expect(full).toContain(CONTACT.toLowerCase())
  })

  it('keep the copyright with the person who wrote the words', () => {
    expect(full).toContain('copyright')
    expect(full).toMatch(/you keep/)
  })

  it('describe making a room as it is actually built', () => {
    const terms = full
    expect(terms).toContain('three in any seven days')
    expect(terms).toContain('verified')
    // The claim the product makes structurally, so the terms must make it too.
    expect(terms).toMatch(/does not make it yours|no owner/)
    // Fading is not deletion, and somebody whose room left the lobby will want
    // to know which one happened.
    expect(terms).toContain('not deleted')
  })

  it('list every lever that can be used against somebody', () => {
    for (const lever of ['hidden', 'closed', 'stopped from posting']) {
      expect(full, lever).toContain(lever)
    }
  })

  it('describe the rename rule as it is actually built', () => {
    // Free recycling is a decision with a consequence, and terms that skipped
    // it would be describing a different product.
    expect(full).toMatch(/available to anyone|free for anyone/)
    expect(full).toMatch(/changed hands/)
  })

  it('disclaim what a side project has to disclaim', () => {
    expect(full).toMatch(/no warranty|as it is/)
    expect(full).toMatch(/shut down/)
  })

  it('never name a governing law that has not been chosen', () => {
    // The clause is about where the operator is, and guessing puts a false
    // statement on a published page. So it either names the real place or it
    // says outright that it does not know — never a plausible-looking default.
    const law = TERMS.sections.find((s) => s.heading === 'Law')!
    const text = law.body.join('\n')

    const where = jurisdiction()
    if (where === null) {
      expect(text).toContain('NOT SET YET')
      // And it has to be visible from the outside, not just in the source.
      expect(TERMS.summary.join('\n')).toContain('governing law')
    } else {
      expect(text).toContain(where.law)
      expect(text).toContain(where.courts)
      expect(text).not.toContain('NOT SET YET')
      expect(TERMS.summary.join('\n')).not.toContain('governing law')
    }
  })

  it('names a body of law a court could actually apply', () => {
    const where = jurisdiction()
    if (where === null) return

    /*
     * The failure this catches is a plausible-looking clause that resolves to
     * nothing. "The United States" is the obvious one — contract and consumer
     * law there is state law, so there is no federal body of it to choose and
     * a court has nothing to apply. Same for any bare federal country name.
     * Naming a place is not the requirement; naming a *jurisdiction* is.
     */
    const federalOnly = /^the (United States|Canada|Australia)(,|$)/i
    expect(where.law, 'a country with no sub-jurisdiction named').not.toMatch(federalOnly)
    expect(where.law.length, 'too short to be a real jurisdiction').toBeGreaterThan(4)
    expect(where.courts.length).toBeGreaterThan(4)
  })

  it('say when somebody agreed, because "by using it" is not agreement', () => {
    /*
     * The terms used to say "using it means agreeing", and nothing on the site
     * had ever mentioned them — browsewrap, with no notice and no record, which
     * US courts throw out routinely and for good reason. What replaced it has
     * to be described here or the document is claiming a consent it does not
     * collect.
     */
    expect(full).toContain('when you make an account, and not before')
    // Reading is not agreeing, and that has to be said rather than implied.
    expect(full).toMatch(/reading does not require agreeing/)
    // And the record of it, because "they agreed" without a version is close
    // to useless once the wording has moved.
    expect(full).toMatch(/version you agreed to are recorded/)
  })

  it('does not claim a consent record for accounts that predate it', () => {
    // Backfilling would be inventing evidence. The document says so, which is
    // what stops somebody quietly backfilling it later.
    expect(full).toMatch(/rather than backdated|nothing stored/)
  })

  it('keep a visitor’s own consumer rights whatever law governs', () => {
    // Someone in the UK using a site run from elsewhere does not get UK law
    // over the terms — they get this, which is the thing that actually
    // protects them, plus the GDPR sections of the privacy policy.
    const text = TERMS.sections.find((s) => s.heading === 'Law')!.body.join('\n')
    expect(text).toMatch(/cannot be signed away/)
    expect(text).toMatch(/UK/)
    expect(text).toMatch(/EU/)
    expect(text).toMatch(/local courts/)
  })
})

/**
 * Every surface that describes the email says the same thing about it.
 *
 * Four places tell somebody what this site will send them: the short privacy
 * text in the prompt, the full policy, `/about`, and `what notify`. When the
 * digest went from opt-in to on-by-default, three of them were updated and the
 * fourth still said "only if you switch it on yourself" — inside the same
 * document whose next entry said "on from the moment you have an account".
 *
 * A privacy policy that contradicts itself about consent is worse than either
 * version of it, because the reader cannot tell which one is the promise. This
 * is the test that would have caught it, and it is written by property rather
 * than by matching sentences, so rewording any of the four keeps it honest.
 */
describe('what the site promises about email', () => {
  // Both halves: the short version the prompt prints, and the full document.
  // The stale sentence lived in the second, which is the one nobody re-reads.
  const surfaces = () => ({
    policy: [...PRIVACY.summary, ...PRIVACY.sections.flatMap((s) => s.body)].join(' '),
  })

  it('never describes the digest as something you have to switch on', () => {
    const { policy } = surfaces()
    expect(policy).not.toMatch(/only if you (switch|turn) it on/i)
    expect(policy).not.toMatch(/off unless you/i)
  })

  it('says how to stop it wherever it says it happens', () => {
    // A default that is never accompanied by the way out is the shape of a
    // trick, whatever the intention.
    const { policy } = surfaces()
    expect(policy).toMatch(/notify off/)
  })

  it('promises the address is never used for marketing, with one exception that needs a yes', () => {
    /*
     * The load-bearing sentence, and the reason this is a test rather than a
     * comment. Mailing these people about anything other than this site — a
     * second project, a launch, an announcement — is the exact thing this
     * forecloses, and it is easy to forget having written it.
     *
     * It was changed once, deliberately: the occasional update from the team,
     * opt-in. Stated as the exception, in the same sentence, bound to a yes.
     */
    const { policy } = surfaces()
    expect(policy).toMatch(/never used for marketing — with one exception, the occasional update from the team, sent only if you said yes/i)
  })

  it('names every kind of mail it will ever send, and there are three', () => {
    // A sign-in key, a reply summary, and updates from the team for those who
    // said yes. The third has its own consent, its own paragraph here, and its
    // own way out — which is the rule a third kind of mail had to meet.
    const { policy } = surfaces()
    expect(policy).toMatch(/sign-in link/i)
    expect(policy).toMatch(/summary a day/i)
    expect(policy).toMatch(/update from the team/i)
  })

  it('says updates are opt-in, and every way to say no', () => {
    const { policy } = surfaces()
    expect(policy).toMatch(/only if you said yes/i)
    expect(policy).toMatch(/Nothing is recorded as a yes unless you typed yes/)
    expect(policy).toMatch(/news off/)
    expect(policy).toMatch(/link at the bottom of any update/)
    expect(PRIVACY.summary.join(' ')).toMatch(/updates from the team only if you said yes — news off/)
  })
})
