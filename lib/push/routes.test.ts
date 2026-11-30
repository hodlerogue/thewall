import { afterEach, describe, expect, it, vi } from 'vitest'

/*
 * The routes have to be off, not broken, on a deploy that has no private key
 * or a database without the alerts migration — which is every deploy until the
 * user sets VAPID_PRIVATE_KEY and runs the migration.
 */

const rpc = vi.fn()
const select = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ rpc, from: () => ({ select: () => ({ limit: select }) }) }),
}))

afterEach(() => {
  vi.unstubAllEnvs()
  rpc.mockReset()
  select.mockReset()
})

describe('the kick route', () => {
  it('is off without keys', async () => {
    vi.stubEnv('VAPID_PRIVATE_KEY', '')
    const { POST } = await import('@/app/api/push/kick/route')
    expect((await POST()).status).toBe(503)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('is off on a database without the migration', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    rpc.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.push_kick_allowed' } })
    const { POST } = await import('@/app/api/push/kick/route')
    expect((await POST()).status).toBe(503)
  })

  it('says busy past its allowance, and claims nothing', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    rpc.mockResolvedValue({ data: false, error: null })
    const { POST } = await import('@/app/api/push/kick/route')
    expect((await POST()).status).toBe(429)
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('answers nothing about what it found', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    rpc.mockImplementation(async (fn: string) => ({ data: fn === 'push_kick_allowed' ? true : [], error: null }))
    const { POST } = await import('@/app/api/push/kick/route')
    const response = await POST()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })
})

describe('the status route', () => {
  it('says not ready without keys', async () => {
    vi.stubEnv('VAPID_PRIVATE_KEY', '')
    const { GET } = await import('@/app/api/push/status/route')
    expect(await (await GET()).json()).toEqual({ ready: false })
  })

  it('says not ready without the migration', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    select.mockResolvedValue({ error: { message: 'relation "public.push_settings" does not exist' } })
    const { GET } = await import('@/app/api/push/status/route')
    expect(await (await GET()).json()).toEqual({ ready: false })
  })

  it('says ready with both', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    select.mockResolvedValue({ error: null })
    const { GET } = await import('@/app/api/push/status/route')
    expect(await (await GET()).json()).toEqual({ ready: true })
  })
})

describe('the hourly backstop', () => {
  it('runs every hour, and asks the kick route', async () => {
    // A .mts file, which is how Netlify knows it is a module. TypeScript will
    // not take that extension in an import, so the path goes through a string.
    const file = '@/netlify/functions/push-sweep.mts'
    const fn = (await import(/* @vite-ignore */ file)) as {
      default: () => Promise<Response>
      config: { schedule: string }
    }
    expect(fn.config.schedule).toBe('@hourly')
    vi.stubEnv('URL', 'https://thewall.example/')
    const fetched = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetched)
    expect((await fn.default()).status).toBe(204)
    expect(fetched).toHaveBeenCalledWith('https://thewall.example/api/push/kick', { method: 'POST' })
    vi.unstubAllGlobals()
  })
})

describe('the daily email schedule', () => {
  const load = async () => {
    const file = '@/netlify/functions/daily-digest.mts'
    return (await import(/* @vite-ignore */ file)) as {
      default: () => Promise<Response>
      config: { schedule: string }
    }
  }

  it('runs at 8am in Phoenix, which is 15:00 UTC all year', async () => {
    expect((await load()).config.schedule).toBe('0 15 * * *')
  })

  it('posts to the digest route with the secret from the environment', async () => {
    vi.stubEnv('URL', 'https://thewall.example')
    vi.stubEnv('DIGEST_SECRET', 'from-the-environment')
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetched)
    expect((await (await load()).default()).status).toBe(204)
    expect(fetched).toHaveBeenCalledWith('https://thewall.example/api/digest', {
      method: 'POST',
      headers: { authorization: 'Bearer from-the-environment' },
    })
    vi.unstubAllGlobals()
  })

  it('does nothing without the secret', async () => {
    vi.stubEnv('URL', 'https://thewall.example')
    vi.stubEnv('DIGEST_SECRET', '')
    const fetched = vi.fn()
    vi.stubGlobal('fetch', fetched)
    await (await load()).default()
    expect(fetched).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

