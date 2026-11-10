import { NextResponse } from 'next/server'
import { pushKeys } from '@/lib/push/send'
import { createAdminClient } from '@/lib/supabase/server'

/**
 * Whether this deployment can send alerts at all, asked by the browser before
 * it offers them. No keys, or a database without the alerts migration, is a
 * plain "no", and the site never asks anybody.
 */
export async function GET() {
  const no = () => NextResponse.json({ ready: false }, { headers: { 'cache-control': 'no-store' } })
  if (!pushKeys()) return no()
  try {
    const { error } = await createAdminClient().from('push_settings').select('id').limit(1)
    if (error) return no()
  } catch {
    return no()
  }
  return NextResponse.json({ ready: true }, { headers: { 'cache-control': 'no-store' } })
}
