import type { Site } from '../../contract/factory/overlaps.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites } from '../../contract/factory/overlaps.js'
import { ADMIT_COMMAND, constructCommand, isOwnerMoveRequest, movingRefRefusal, npxConstructCommand, OWNER_MOVE_REQUESTS, OWNER_MOVES, ownerMoveCommand, ownerMoveOf, ownerMoveRequestOf, ownerMoveUsage, pnpmCommand, QUALITY_COMMAND } from '../../core/command-registry/owner-commands.js'
import { admitCommandOf } from '../../supervisor/derive-queues.js'
import { isRequestKind, requestOf, USAGE } from '../../window/window-requests.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const CONCEPT_ID = 'owner-commands'
const OWNER = 'scripts/core/command-registry/owner-commands.ts'
const RETIRED_PENDING_TABLE = path.join(import.meta.dirname, 'owner-commands-pending.json')
const TOLD_TO_THE_OWNER = `export const told = 'run pnpm lint yourself'\n`

const concept = CONCEPTS.find(candidate => candidate.id === CONCEPT_ID)!

function countsOf(sites: readonly Site[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const { file } of sites)
    counts[file] = (counts[file] ?? 0) + 1
  return counts
}

function sitesIn(root: string): Record<string, number> {
  return countsOf(findSites(root, [concept]))
}

const scratchRoots: string[] = []

function fixtureTree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-commands-seal-'))
  scratchRoots.push(root)
  mkdirSync(path.join(root, 'scripts'))
  mkdirSync(path.join(root, 'src'))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

afterAll(() => {
  scratchRoots.forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('the owner of owner commands', () => {
  it('builds a command line from its program, its head and its arguments', () => {
    expect(pnpmCommand('handoff:write', 'handoff.md', 'draft.md')).toBe('pnpm handoff:write handoff.md draft.md')
    expect(pnpmCommand('board')).toBe('pnpm board')
    expect(constructCommand('doctor', '--dir', '.')).toBe('construct doctor --dir .')
    expect(constructCommand('intake', '--admit', 1797)).toBe('construct intake --admit 1797')
    expect(npxConstructCommand('attach', '--dir', '\'/tmp/a b\'')).toBe('npx mikoshi-construct attach --dir \'/tmp/a b\'')
    expect(QUALITY_COMMAND).toBe('pnpm run quality')
  })

  it('holds the admit command the queue tells the owner to run, with or without a lane', () => {
    expect(ADMIT_COMMAND).toBe('pnpm intake --admit')
    expect(admitCommandOf(1802, 'lane-2')).toBe('pnpm intake --admit <parking>/lane-2/1802.md')
    expect(admitCommandOf(1802, '')).toBe('pnpm intake --admit <parking>/1802.md')
    expect(admitCommandOf(1802, null)).toBe('pnpm intake --admit <parking>/1802.md')
  })

  it('the owner moves are commands of the owner-commands contract', () => {
    expect(OWNER_MOVES).toEqual(['stop', 'launch', 'takeover', 'requeue', 'drop'])
    expect(OWNER_MOVES.map(move => ownerMoveCommand(move, move === 'requeue' ? 'launch:1784' : 1828))).toEqual([
      'pnpm bus:request owner.stop --card 1828',
      'pnpm bus:request owner.launch --card 1828',
      'pnpm bus:request owner.takeover --card 1828',
      'pnpm bus:request owner.requeue --task launch:1784',
      'pnpm bus:request owner.drop --card 1828',
    ])
    expect(OWNER_MOVE_REQUESTS.every(kind => isRequestKind(kind) && isOwnerMoveRequest(kind))).toBe(true)
    expect(OWNER_MOVE_REQUESTS.map(ownerMoveOf)).toEqual([...OWNER_MOVES])
    expect(OWNER_MOVES.map(move => requestOf(ownerMoveCommand(move, move === 'requeue' ? 'launch:1784' : 1828).split(' ').slice(2)))).toEqual([
      { kind: 'owner.stop', card: 1828 },
      { kind: 'owner.launch', card: 1828 },
      { kind: 'owner.takeover', card: 1828 },
      { kind: 'owner.requeue', task_key: 'launch:1784' },
      { kind: 'owner.drop', card: 1828 },
    ])
    expect(ownerMoveRequestOf('owner.drop', ['owner.drop', '--card', '#1828', '--reason', 'not needed'])).toEqual({ kind: 'owner.drop', card: 1828, reason: 'not needed' })
    expect(ownerMoveRequestOf('owner.drop', ['owner.drop', '--card', '1828', '--reason'])).toEqual({ kind: 'owner.drop', card: 1828 })
    expect(ownerMoveRequestOf('owner.stop', ['owner.stop', '--card', '1828', '--reason', 'x'])).toEqual({ kind: 'owner.stop', card: 1828 })
    expect(ownerMoveUsage()).toContain('owner.drop --card <N> --reason <why the card is dropped>')
    expect(ownerMoveRequestOf('owner.stop', ['owner.stop', '--card', '#1828'])).toEqual({ kind: 'owner.stop', card: 1828 })
    expect(ownerMoveRequestOf('owner.stop', ['owner.stop', '--card', 'none'])).toBeNull()
    expect(ownerMoveRequestOf('owner.requeue', ['owner.requeue'])).toBeNull()
    expect(USAGE).toContain(ownerMoveUsage())
    expect(isOwnerMoveRequest('takeover')).toBe(false)
  })

  it('refuses the first witness whose command names origin/main and passes one pinned at HEAD', () => {
    const pinned = { criterion: 'diff against the base', command: 'git diff --quiet HEAD' }
    const moving = { criterion: 'diff against main', command: 'git diff --quiet origin/main' }
    expect(movingRefRefusal([pinned])).toBeNull()
    expect(movingRefRefusal([pinned, moving])).toBe('witness "diff against main" names origin/main, which moves while the run goes; compare with HEAD, which the launcher pins at the base')
    const alsoMoving = { criterion: 'log against main', command: 'git log origin/main..HEAD' }
    expect(movingRefRefusal([pinned, moving, alsoMoving])).toContain('witness "diff against main"')
    expect(movingRefRefusal([{ criterion: 'a branch', command: 'git log origin/mainline' }])).toBeNull()
  })

  it('is the owner the factory contract names', () => {
    expect(concept.owner).toBe(OWNER)
    expect(concept.ownerExists).toBe(true)
  })
})

describe('the owner-commands seal', () => {
  it('an owner command literal outside the owner is red, whatever file holds it', () => {
    const root = fixtureTree({
      [OWNER]: TOLD_TO_THE_OWNER,
      'scripts/window/told.ts': TOLD_TO_THE_OWNER,
      'scripts/window/told-twice.ts': `${TOLD_TO_THE_OWNER}${TOLD_TO_THE_OWNER}`,
      'src/planted.ts': TOLD_TO_THE_OWNER,
    })

    expect(sitesIn(root)).toEqual({ 'scripts/window/told.ts': 1, 'scripts/window/told-twice.ts': 2, 'src/planted.ts': 1 })
  })

  it('no file outside the owner holds an owner command literal, and no pending table stands in for one', () => {
    expect(sitesIn(REPO_ROOT)).toEqual({})
    expect(existsSync(RETIRED_PENDING_TABLE)).toBe(false)
  })

  it('the factory contract records no overlap of the concept', () => {
    const factory = recordedFactory(REPO_ROOT) as { overlaps: Record<string, Record<string, number>> }

    expect(factory.overlaps[CONCEPT_ID]).toEqual({})
  })
})
