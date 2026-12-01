import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../..')
const ownerMergesText = readFileSync(path.join(root, 'architecture/owner-merges.md'), 'utf8')
const paragraphs = ownerMergesText.split('\n').filter(line => line.trim() !== '')
const ratchetGrowsAt = paragraphs.findIndex(line => line.includes('`ratchet_grows`'))
const catchUp = paragraphs.slice(ratchetGrowsAt + 1, ratchetGrowsAt + 5).join(' ')

describe('architecture/owner-merges.md: the catch-up gate:bus exception to ratchet growth', () => {
  it('stands right after the ratchet_grows rule', () => {
    expect(ratchetGrowsAt).toBeGreaterThanOrEqual(0)
    expect(catchUp).toContain('the one exception to «ratchet growth')
  })

  it.each<[string, string[]]>([
    ['the whole diff is the gate:bus line', ['whose whole diff is the `gate:bus` line of `contract/ratchet.json`']],
    ['set to the value measured on main', ['set to the value measured on main']],
    ['merged by the window under the shard', ['is merged by the window under the shard']],
    ['recorded == measured is checked before the merge', [
      'Before the merge the window checks that the value recorded',
      'the value recorded after the merge equals the value measured',
    ]],
    ['every other ratchet growth stays the owner\'s', ['Every other ratchet growth stays Eli\'s']],
    ['ends when #2574 is in main', ['The exception ends when #2574 is in main']],
  ])('states that %s', (_, phrases) => {
    for (const phrase of phrases)
      expect(catchUp).toContain(phrase)
  })
})
