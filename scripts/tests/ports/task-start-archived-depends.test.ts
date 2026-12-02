import type { DatabaseSync } from 'node:sqlite'
import type { DependencySources } from '../../nodes/launch/dependency-readings.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { dependencyReadings } from '../../nodes/launch/dependency-readings.js'

const MERGED_DEPENDENCY = 2517
const CLOSED_DEPENDENCY = 2537
const DROPPED_DEPENDENCY = 2538
const OPEN_DEPENDENCY = 2539
const MERGED_BY_PR = 2540
const ARCHIVED: Readonly<Record<string, readonly number[]>> = { merged: [MERGED_DEPENDENCY], closed: [CLOSED_DEPENDENCY], dropped: [DROPPED_DEPENDENCY] }
const JOURNAL = [{ event: 'merge', task: '2541' }]
const SCRIPTS = path.resolve(import.meta.dirname, '../..')
const CALLERS = ['ports/task-start.ts', 'nodes/launch/launch-candidates.ts']
const SHARED_READING = /import \{ dependencyReadings(?: as \w+)? \} from '(?:\.\.?\/)+(?:nodes\/launch\/)?dependency-readings\.js'/
const OWN_READING = /pullRequests: \(\) => \[?\.{0,3}prs\.all\(db\)/

const anyBus = {} as DatabaseSync
const asked: string[] = []
const sources: DependencySources<typeof JOURNAL[number]> = {
  pullRequests: () => [{ card_id: MERGED_BY_PR, state: 'merged' }, { card_id: OPEN_DEPENDENCY, state: 'open' }],
  archivedInState: (_db, state) => {
    asked.push(state)
    return ARCHIVED[state] ?? []
  },
  journal: () => JOURNAL,
}

function mergedCards(): number[] {
  return dependencyReadings(anyBus, sources).pullRequests().flatMap(pr => pr.state === 'merged' && pr.card_id !== null ? [pr.card_id] : [])
}

describe('task:start judges depends on the reading the launch node uses', () => {
  it('reads a depends archived merged or closed as merged, so a card on #2517 and #2537 starts as the launch node judges it', () => {
    expect(mergedCards()).toEqual(expect.arrayContaining([MERGED_DEPENDENCY, CLOSED_DEPENDENCY]))
  })

  it('asks the archive only for the merged and closed states, never dropped', () => {
    asked.length = 0
    mergedCards()
    expect(asked).toEqual(['merged', 'closed'])
    expect(mergedCards()).not.toContain(DROPPED_DEPENDENCY)
  })

  it('keeps the pull requests and the journal it read before, an open pull request staying open', () => {
    const readings = dependencyReadings(anyBus, sources)
    expect(readings.pullRequests()).toEqual(expect.arrayContaining([{ card_id: MERGED_BY_PR, state: 'merged' }, { card_id: OPEN_DEPENDENCY, state: 'open' }]))
    expect(mergedCards()).not.toContain(OPEN_DEPENDENCY)
    expect(readings.journal()).toBe(JOURNAL)
  })

  it.each(CALLERS)('%s judges depends through the one shared reading and builds none of its own', (caller) => {
    const source = readFileSync(path.join(SCRIPTS, caller), 'utf8')
    expect(source).toMatch(SHARED_READING)
    expect(source).not.toMatch(OWN_READING)
  })
})
