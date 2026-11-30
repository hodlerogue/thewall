import { createAdminClient } from '@/lib/supabase/server'
import { pushKeys, sendDue, type Outcome } from '@/lib/push/send'

/**
 * One pass over whoever is owed an alert, shared by the kick route, the hourly
 * backstop (which calls the kick route) and the end of the daily digest.
 *
 * `throttled` spends the public route's allowance, which the digest, holding
 * its own secret, does not need to.
 */
export type AlertRun =
  | { state: 'off' }
  | { state: 'busy' }
  | { state: 'done'; outcome: Outcome }

export async function runAlerts(options: { throttled: boolean }): Promise<AlertRun> {
  const keys = pushKeys()
  if (!keys) return { state: 'off' }

  let admin
  try {
    admin = createAdminClient()
  } catch {
    return { state: 'off' }
  }

  if (options.throttled) {
    const { data, error } = await admin.rpc('push_kick_allowed')
    // No such function: the database has not had the alerts migration yet.
    if (error) return { state: 'off' }
    if (data !== true) return { state: 'busy' }
  }

  return { state: 'done', outcome: await sendDue(admin, keys) }
}
