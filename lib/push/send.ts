import webpush from 'web-push'
import { CONTACT } from '@/lib/legal/documents'
import { isPushService } from '@/lib/push/endpoints'
import { alertFor } from '@/lib/push/message'

/**
 * Sending the alerts `claim_pushes` says are owed.
 *
 * The claim has already marked them sent, so this never decides who gets one
 * and never sends one twice. A failure here loses that alert, and the count at
 * the prompt is still right.
 */

export interface PushKeys {
  publicKey: string
  privateKey: string
  subject: string
}

/**
 * The keys, or null, which means alerts are off.
 *
 * Read with literal `process.env.X` defaults on purpose: Next only builds a
 * NEXT_PUBLIC_ value into server code where it sees it spelled out, and the
 * public key is set at build time in netlify.toml, not at run time.
 */
export function pushKeys(
  publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  privateKey = process.env.VAPID_PRIVATE_KEY,
  subject = process.env.VAPID_SUBJECT,
): PushKeys | null {
  if (!publicKey?.trim() || !privateKey?.trim()) return null
  return {
    publicKey: publicKey.trim(),
    privateKey: privateKey.trim(),
    subject: subject?.trim() || `mailto:${CONTACT}`,
  }
}

export interface Device {
  endpoint: string
  p256dh: string
  auth: string
}

export interface Claim {
  profile_id: string
  post_id: number
  room: string
  post_no: number
  unread: number
  devices: Device[] | null
  /** Absent before 20261201000000. */
  authors?: string[] | null
  on_your_reply?: boolean | null
}

/** Sends one, and says what the push service answered. 0 means no answer. */
export type Transport = (device: Device, payload: string, keys: PushKeys, topic: string) => Promise<number>

const webPush: Transport = async (device, payload, keys, topic) => {
  try {
    const result = await webpush.sendNotification(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      payload,
      {
        vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
        // A phone that is off for half a day gets it when it comes back; one off
        // for longer has the count at the prompt instead.
        TTL: 12 * 60 * 60,
        urgency: 'normal',
        topic,
        timeout: 4_000,
      },
    )
    return result.statusCode
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode
    return typeof status === 'number' ? status : 0
  }
}

interface Rpc {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export interface Outcome {
  claimed: number
  sent: number
  dropped: number
  failed: number
}

/** Few enough that a run finishes inside a serverless time limit. */
const PER_RUN = 60
const AT_ONCE = 10

export async function sendDue(admin: Rpc, keys: PushKeys, send: Transport = webPush): Promise<Outcome> {
  const outcome: Outcome = { claimed: 0, sent: 0, dropped: 0, failed: 0 }

  const { data, error } = await admin.rpc('claim_pushes', { p_limit: PER_RUN })
  if (error) throw new Error(`push: could not claim: ${error.message}`)
  const claims = (data ?? []) as Claim[]
  outcome.claimed = claims.length

  const jobs = claims.flatMap((claim) =>
    (claim.devices ?? []).map((device) => ({ claim, device })),
  )

  let stop = false
  for (let at = 0; at < jobs.length && !stop; at += AT_ONCE) {
    await Promise.all(
      jobs.slice(at, at + AT_ONCE).map(async ({ claim, device }) => {
        // Checked again here, as well as in the database, in case a row ever
        // arrives some other way.
        if (!isPushService(device.endpoint)) {
          await admin.rpc('drop_push_endpoint', { p_endpoint: device.endpoint })
          outcome.dropped += 1
          return
        }
        const alert = alertFor({
          room: claim.room,
          postNo: claim.post_no,
          unread: claim.unread,
          authors: claim.authors,
          onYourReply: claim.on_your_reply,
        })
        const status = await send(device, JSON.stringify(alert), keys, `t${claim.post_id}`)

        if (status >= 200 && status < 300) {
          outcome.sent += 1
        } else if (status === 404 || status === 410) {
          // The browser unsubscribed, or the person revoked permission.
          await admin.rpc('drop_push_endpoint', { p_endpoint: device.endpoint })
          outcome.dropped += 1
        } else {
          outcome.failed += 1
          const host = new URL(device.endpoint).host
          if (status === 429) {
            stop = true
            console.warn(`push: ${host} asked us to slow down; the rest of this run is skipped`)
          } else if (status === 401 || status === 403) {
            stop = true
            console.error(`push: ${host} refused our keys (${status}) — VAPID_PRIVATE_KEY may not match the public key`)
          } else {
            console.warn(`push: ${host} answered ${status || 'nothing'}`)
          }
        }
      }),
    )
  }
  return outcome
}
