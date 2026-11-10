import { NextResponse } from 'next/server'
import { runAlerts } from '@/lib/push/run'

/**
 * "Go and look." Sent by the database when a reply lands, and once an hour by
 * the backstop.
 *
 * Public and unauthenticated on purpose. It carries nothing and decides
 * nothing: `claim_pushes` works out for itself who is owed an alert, so a forged
 * call finds nothing new. That is what keeps any secret out of the database
 * and out of this public repository. What a caller can do is bounded by
 * `push_kick_allowed`, sixty a minute.
 *
 * It answers nothing about what it found.
 */
export async function POST() {
  try {
    const run = await runAlerts({ throttled: true })
    if (run.state === 'off') return NextResponse.json({ error: 'not configured' }, { status: 503 })
    if (run.state === 'busy') return NextResponse.json({ error: 'busy' }, { status: 429 })
    if (run.outcome.claimed > 0) {
      const { claimed, sent, dropped, failed } = run.outcome
      console.log(`push: ${claimed} owed, ${sent} sent, ${dropped} dropped, ${failed} failed`)
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('push: kick failed', error)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
