import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LORE, PLAIN_LORE } from '../../../src/ui/lore.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const LORE_DIR = path.join(ROOT, 'src/ui/lore')
const LORE_ENTRY = path.join(ROOT, 'src/ui/lore.ts')
const RETIRED_EXPECT_LORE = path.join(ROOT, 'src/ui/expect-lore.ts')
const LINE_FLOOR = 800

function linesOf(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n')
}

describe('the lore lives split under src/ui/lore/', () => {
  it('no file under src/ui/lore/ is over the line floor', () => {
    const files = readdirSync(LORE_DIR, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts'))

    expect(files.length).toBeGreaterThan(1)
    expect(files.filter(name => linesOf(path.join(LORE_DIR, name)).length > LINE_FLOOR)).toEqual([])
  })

  it('src/ui/lore.ts is gone or a re-export of src/ui/lore/ within the line floor', () => {
    if (!existsSync(LORE_ENTRY))
      return
    const lines = linesOf(LORE_ENTRY).filter(line => line.trim() !== '')

    expect(lines.length).toBeLessThanOrEqual(LINE_FLOOR)
    expect(lines.filter(line => !/^export (?:type )?\{[^}]*\} from '\.\/(?:lore\/|header-lore\.js)/.test(line))).toEqual([])
  })

  it('src/ui/expect-lore.ts moved under src/ui/lore/', () => {
    expect(existsSync(RETIRED_EXPECT_LORE)).toBe(false)
    expect(existsSync(path.join(LORE_DIR, 'expect.ts'))).toBe(true)
  })

  it('every lore key has its plain twin and every plain key its lore twin', () => {
    expect(Object.keys(PLAIN_LORE).sort()).toEqual(Object.keys(LORE).sort())
  })

  it('a lore string and its plain twin are both strings or both functions', () => {
    const plain = PLAIN_LORE as unknown as Record<string, unknown>
    const mismatched = Object.entries(LORE).filter(([key, value]) => typeof value !== typeof plain[key]).map(([key]) => key)

    expect(mismatched).toEqual([])
  })
})
