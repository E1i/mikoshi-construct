import type { Run } from '../../../ci/layers.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { throughQueue } from '../../../ci/prepush.js'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const PREPUSH = 'scripts/ci/prepush.ts'
const PREPUSH_ENTRY = 'scripts/ci/prepush-entry.ts'
const LOCK_IMPORT = /from '[^']*quality\/lock\.js'/
const FULL_RUN: Run = { kind: 'full', why: 'fixture' }
const LAYER_RUN: Run = { kind: 'layers', layers: [], tests: [] }
const QUEUED = 3
const DIRECT = 4

function sourceLines(file = PREPUSH): string[] {
  return readFileSync(path.join(REPO, file), 'utf8').split('\n')
}

describe('throughQueue takes the machine lock from the pre-push entry, not from a default', () => {
  it('throughQueue declares no default queue', () => {
    expect(throughQueue.length).toBe(3)
    const declaration = sourceLines().find(line => line.startsWith('export function throughQueue('))
    expect(declaration).toBeDefined()
    expect(declaration).not.toContain('heavyStep')
    expect(declaration).not.toMatch(/queue[^,)]*=/)
  })

  it('heavyStep is named only in the pre-push entry, and prepush.ts imports no lock', () => {
    expect(sourceLines().filter(line => /\bheavyStep\b/.test(line) || LOCK_IMPORT.test(line))).toEqual([])
    const entry = sourceLines(PREPUSH_ENTRY)
    expect(entry.some(line => LOCK_IMPORT.test(line))).toBe(true)
    expect(entry.some(line => /processParts\(heavyStep\)/.test(line))).toBe(true)
  })

  it('a full run goes through the queue it is given, a layered run does not', async () => {
    const queued: string[] = []
    const queue = async (step: () => Promise<number>): Promise<number> => {
      queued.push('queued')
      return step()
    }
    expect(await throughQueue(FULL_RUN, async () => QUEUED, queue)).toBe(QUEUED)
    expect(await throughQueue(LAYER_RUN, async () => DIRECT, queue)).toBe(DIRECT)
    expect(queued).toEqual(['queued'])
  })
})
