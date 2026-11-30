import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every migration has a probe in `scripts/migrations.sh`.
 *
 * `db-deploy.sh` stops at the first migration without one, so a missing line
 * leaves every later migration unapplied, and nothing else notices: the app
 * tests, the database tests and the bundle all read the migrations directly.
 * Seven were missed in a row that way.
 */

const ROOT = join(__dirname, '..', '..')

const migrations = readdirSync(join(ROOT, 'supabase', 'migrations')).filter((name) =>
  name.endsWith('.sql'),
)

const probed = readFileSync(join(ROOT, 'scripts', 'migrations.sh'), 'utf8')
  .split('\n')
  .map((line) => line.match(/^\s*"([0-9_a-z]+\.sql)\|/)?.[1])
  .filter((name): name is string => Boolean(name))

describe('the deploy script knows every migration', () => {
  it('finds both lists at all, so a passing suite means something', () => {
    expect(migrations.length).toBeGreaterThan(30)
    expect(probed.length).toBeGreaterThan(20)
  })

  it('has a probe for every migration', () => {
    expect(migrations.filter((name) => !probed.includes(name))).toEqual([])
  })

  it('has no probe for a migration that is not there', () => {
    expect(probed.filter((name) => !migrations.includes(name))).toEqual([])
  })

  it('has one probe each, since only the first would ever be read', () => {
    expect(probed.filter((name, i) => probed.indexOf(name) !== i)).toEqual([])
  })
})
