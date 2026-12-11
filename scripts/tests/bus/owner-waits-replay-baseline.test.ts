import type { RecordedWait } from './owner-waits-replay.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanText } from '../../privacy/scan.js'
import { opensOwnerWait, OWNER_WAIT_CLASSES, OWNER_WAITS_FIXTURE, recordedWaits, replayLines, replayOwnerWaits, WINDOW_OPENS_AT } from './owner-waits-replay.js'

const RECORDED_PER_CLASS = {
  'touches': 79,
  'dead-end-route': 14,
  'sandbox': 4,
  'shard-renewal': 4,
  'owner-boundary': 6,
  'design': 11,
  'round-limit': 2,
} as const

const RECORDED_WAITS = 120
const RECORDED_MECHANICAL = 101

describe('the owner waits since 2026-12-05 17:00Z', () => {
  const waits = recordedWaits()

  it('holds 120 distinct waits opened inside the window', () => {
    expect(waits).toHaveLength(RECORDED_WAITS)
    expect(new Set(waits.map(wait => wait.wait)).size).toBe(RECORDED_WAITS)
    expect(waits.every(wait => wait.event.ts >= WINDOW_OPENS_AT)).toBe(true)
  })

  it('labels every wait with its class: 79 touches, 14 dead-end route, 4 sandbox, 4 shard renewal, 6 owner boundary, 11 design, 2 round limit', () => {
    const counted = Object.fromEntries(OWNER_WAIT_CLASSES.map(name => [name, waits.filter(wait => wait.class === name).length]))
    expect(counted).toEqual(RECORDED_PER_CLASS)
  })

  it('marks 101 of them mechanical', () => {
    expect(waits.filter(wait => wait.mechanical)).toHaveLength(RECORDED_MECHANICAL)
  })

  it('carries no home path and no unlisted domain', () => {
    expect(scanText(readFileSync(OWNER_WAITS_FIXTURE, 'utf8'), OWNER_WAITS_FIXTURE)).toEqual([])
  })

  it('replayed through today\'s admission and route, opens every recorded wait again, per class', () => {
    const replay = replayOwnerWaits(waits)
    for (const name of OWNER_WAIT_CLASSES)
      expect(replay.classes[name]).toEqual({ recorded: RECORDED_PER_CLASS[name], open: RECORDED_PER_CLASS[name] })
    expect(replay.total).toEqual({ recorded: RECORDED_WAITS, open: RECORDED_WAITS })
    expect(replay.mechanical).toEqual({ recorded: RECORDED_MECHANICAL, open: RECORDED_MECHANICAL })
    expect(replay.stillOpen).toEqual(waits.map(wait => wait.wait))
    expect(replayLines(replay)).toEqual([
      'touches: 79 of 79 open',
      'dead-end-route: 14 of 14 open',
      'sandbox: 4 of 4 open',
      'shard-renewal: 4 of 4 open',
      'owner-boundary: 6 of 6 open',
      'design: 11 of 11 open',
      'round-limit: 2 of 2 open',
      'mechanical: 101 of 101 open',
      'total: 120 of 120 open',
    ])
  })

  it('opens an owner wait on owner.wait.opened and on card.waiting, and on nothing else', () => {
    expect(['owner.wait.opened', 'card.waiting', 'card.admitted'].map(type => opensOwnerWait({ type }))).toEqual([true, true, false])
  })

  it('counts a wait a route settles without an owner wait as closed, in its own class only', () => {
    const settlesSandbox = (wait: RecordedWait) => wait.class === 'sandbox'
      ? [{ ...wait.event, type: 'card.admitted', dedupeKey: `replay.settled:${wait.wait}` }]
      : [wait.event]
    const replay = replayOwnerWaits(waits, settlesSandbox)
    expect(replay.classes.sandbox).toEqual({ recorded: 4, open: 0 })
    expect(replay.classes.touches).toEqual({ recorded: 79, open: 79 })
    expect(replay.mechanical.open).toBe(RECORDED_MECHANICAL - 4)
    expect(replay.stillOpen).toHaveLength(RECORDED_WAITS - 4)
  })
})

describe('reading an owner-waits fixture', () => {
  const [sample] = recordedWaits()

  function fixtureOf(...lines: string[]): string {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'owner-waits-')), 'waits.jsonl')
    writeFileSync(file, lines.join('\n'))
    return file
  }

  it('skips blank lines', () => {
    expect(recordedWaits(fixtureOf('', JSON.stringify(sample), '  ', ''))).toEqual([sample])
  })

  it('refuses a wait whose class is not one of the seven', () => {
    expect(() => recordedWaits(fixtureOf(JSON.stringify({ ...sample, class: 'weather' })))).toThrow('line 1 of the owner-waits fixture names no known class: weather')
    expect(() => recordedWaits(fixtureOf(JSON.stringify({ ...sample, class: 7 })))).toThrow('names no known class: 7')
  })

  it('refuses a mechanical mark its class contradicts', () => {
    const design = { ...sample, wait: 'Q1', class: 'design', mechanical: true }
    expect(() => recordedWaits(fixtureOf(JSON.stringify(sample), JSON.stringify(design)))).toThrow('line 2 of the owner-waits fixture marks Q1 mechanical=true, its class design says otherwise')
  })
})
