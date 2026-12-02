import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runMove } from '../../../src/commands/intake/move.js'
import { parkingTree } from '../../../src/commands/intake/parking-tree.js'
import { CARD_MOVED, EVENT_PAYLOADS } from '../../core/events.js'
import { archiveCardFile } from '../../intake/card-archive.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const RUNTIME_ROOTS = ['scripts', 'src']
const TESTS_ROOT = 'scripts/tests'

const LANE_FOLDER_HANDLING = [
  /\bparkingLane\b/,
  /\bLaneOnDisk\b/,
  /\bremoveEmptyLane\b/,
  /\b(?:read|write)LaneJson\b/,
  /\bisLane\(/,
  /\badmitFromJournal\b/,
  /\bparkedAcrossLanes\b/,
  /\bmovedLane\(/,
  /\bparkedText\(/,
  /\bparking\w*,\s*['"`]lane-/,
]

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function runtimeModules(dir: string): string[] {
  return readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.posix.join(dir, entry.name)
    if (entry.isDirectory())
      return relative === TESTS_ROOT || entry.name === 'node_modules' ? [] : runtimeModules(relative)
    return /\.(?:ts|mjs)$/.test(entry.name) ? [relative] : []
  })
}

function parkingWithALaneFolder(): { parking: string, lane: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'no-lane-folders-'))
  roots.push(root)
  const parking = path.join(root, 'parking')
  const lane = path.join(parking, 'lane-2')
  mkdirSync(lane, { recursive: true })
  writeFileSync(path.join(lane, '41.md'), 'card: #41\n')
  writeFileSync(path.join(lane, 'lane.json'), '{}')
  return { parking, lane }
}

describe('lanes live only in the bus', () => {
  it('no runtime source under src/ or scripts/ creates, lists, renames into or deletes a parking lane folder', () => {
    const offenders = RUNTIME_ROOTS.flatMap(runtimeModules).flatMap((file) => {
      const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      return LANE_FOLDER_HANDLING.filter(pattern => pattern.test(text)).map(pattern => `${file}: ${pattern.source}`)
    })
    expect(offenders).toEqual([])
  })

  it('card.moved is declared with a lane and no from or to path', () => {
    const declared = JSON.parse(readFileSync(path.join(REPO_ROOT, 'declarations/events/card.moved.json'), 'utf8')) as { payload: string[] }
    expect(declared.payload).toEqual(['lane'])
    expect(EVENT_PAYLOADS[CARD_MOVED]).toEqual(['lane'])
  })

  it('a move into a lane records card.moved {lane} and makes no folder in parking', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'no-lane-folders-move-'))
    roots.push(root)
    const parking = path.join(root, 'parking')
    mkdirSync(parking)
    const recorded: unknown[] = []
    const result = runMove({ move: '#42', to: 'lane-3', draft: undefined, taken: undefined, admit: undefined, parking, events: event => recorded.push(event) }, () => new Date('2026-11-30T10:00:00.000Z'))
    expect(result).toMatchObject({ status: 'moved', to: 'lane-3', event: CARD_MOVED })
    expect(recorded).toMatchObject([{ type: CARD_MOVED, cardId: 42, payload: { lane: 'lane-3' } }])
    expect(readdirSync(parking)).toEqual([])
  })

  it('a move to a lane-like name that is no bus lane is refused, so no such folder is made', () => {
    const { parking } = parkingWithALaneFolder()
    const result = runMove({ move: '#41', to: 'lane-bus-1', draft: undefined, taken: undefined, admit: undefined, parking, events: () => {} })
    expect(result.status).toBe('refused')
    expect(existsSync(path.join(parking, 'lane-bus-1'))).toBe(false)
  })

  it('close leaves a lane folder alone and the parking walk does not enter it', () => {
    const { parking, lane } = parkingWithALaneFolder()
    expect(archiveCardFile(parking, 41)).toBe('absent')
    expect(readdirSync(lane).sort()).toEqual(['41.md', 'lane.json'])
    expect(parkingTree(parking)).toEqual([parking])
  })
})
