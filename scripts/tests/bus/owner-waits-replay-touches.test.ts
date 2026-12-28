import type { ClosureScope } from '../../intake/card-closure.js'
import type { RecordedEvent, RecordedWait } from './owner-waits-replay.js'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cardClosure, namedPathsIn, pathsOutsideTheClosure, repositoryAt, RepositoryIndex } from '../../intake/card-closure.js'
import { recordedWaits, replayOwnerWaits } from './owner-waits-replay.js'

interface ScopedWait extends RecordedWait {
  scope?: ClosureScope & { admission: number }
}

const REPOSITORY = new RepositoryIndex(repositoryAt(path.join(import.meta.dirname, '..', '..', '..')))

function textOf(wait: RecordedWait): string {
  return String(wait.event.payload.text ?? '')
}

const SHORTHAND_ROOT = 'scripts'
const REPLAY_TIMEOUT_MS = 120_000
const MEASURED = { scoped: 47, settled: 9 }

const RENAMED_SINCE_RECORDED: Readonly<Record<string, string>> = { 'src/ui/lore.ts': 'src/ui/lore/index.ts' }
const LORE_READER_SINCE_RECORDED: Readonly<Record<string, string>> = { 'src/commands/board/bus.ts': 'src/commands/board/bus-sessions.ts' }

const CORE_FILE_IN_A_FOLDER = /^scripts\/core\/[^/]+\/([^/]+)$/
const MOVED_FROM_FLAT_CORE = new Map<string, string>(REPOSITORY.files.flatMap((file) => {
  const name = CORE_FILE_IN_A_FOLDER.exec(file)?.[1]
  return name === undefined ? [] : [[`scripts/core/${name}`, file] as const]
}))

function todaysPath(recorded: string): string {
  return RENAMED_SINCE_RECORDED[recorded] ?? (REPOSITORY.files.includes(recorded) ? recorded : MOVED_FROM_FLAT_CORE.get(recorded) ?? recorded)
}

function onTodaysTree(scope: ClosureScope & { admission: number }): ClosureScope & { admission: number } {
  return { ...scope, touches: scope.touches.map(todaysPath) }
}

let trackedFiles: ReadonlySet<string> | undefined

function trackedPathsIn(text: string): string[] {
  trackedFiles ??= new Set(REPOSITORY.files)
  const tracked = trackedFiles
  return [...new Set(namedPathsIn(text).flatMap(named => [named, `${SHORTHAND_ROOT}/${named}`].map(todaysPath).filter(file => tracked.has(file)).slice(0, 1)))]
}

const OPENING = new Map<string, string[]>()

function stillOpening(wait: ScopedWait): string[] {
  const known = OPENING.get(wait.wait)
  if (known !== undefined)
    return known
  const named = trackedPathsIn(textOf(wait)).map(file => LORE_READER_SINCE_RECORDED[file] ?? file)
  const opening = wait.scope === undefined ? named : pathsOutsideTheClosure({ ...onTodaysTree(wait.scope), closure: cardClosure(onTodaysTree(wait.scope), REPOSITORY) }, [], named)
  OPENING.set(wait.wait, opening)
  return opening
}

function settles(wait: ScopedWait): boolean {
  return wait.class === 'touches' && wait.scope !== undefined && trackedPathsIn(textOf(wait)).length > 0 && stillOpening(wait).length === 0
}

function throughTheClosure(wait: ScopedWait): readonly RecordedEvent[] {
  if (!settles(wait))
    return [wait.event]
  return [{ ...wait.event, type: 'card.admitted', dedupeKey: `replay.closure:${wait.wait}` }]
}

describe('the owner waits since 2026-12-05 17:00Z, replayed through the answer\'s check over the closure recorded at admission', () => {
  const waits: ScopedWait[] = recordedWaits()
  const touches = waits.filter(wait => wait.class === 'touches')
  const scoped = touches.filter(wait => wait.scope !== undefined)

  it('carries the admitted touches, creates and risk for 47 of the 79 touches waits; the journal no longer holds the admission before the other 32', () => {
    expect(touches).toHaveLength(79)
    expect(scoped).toHaveLength(47)
    expect(scoped.every(wait => wait.scope!.touches.length > 0)).toBe(true)
  })

  it('opens no touches wait for a path the answer\'s check follows through the recorded closure', () => {
    const replay = replayOwnerWaits(waits, throughTheClosure)
    const stillOpen = scoped.filter(wait => replay.stillOpen.includes(wait.wait))
    for (const wait of scoped.filter(settles))
      expect(stillOpen, wait.wait).not.toContain(wait)
    expect({ scoped: scoped.length, settled: scoped.length - stillOpen.length }).toEqual(MEASURED)
    expect(replay.classes.touches).toEqual({ recorded: 79, open: 79 - MEASURED.settled })
    expect(replay.classes.design.open).toBe(11)
  }, REPLAY_TIMEOUT_MS)

  it('the answer\'s check leaves a wait open for a path outside the closure, a registered derived file, an owner-plan path and the ratchet', () => {
    const scope = { touches: ['scripts/window/beat-schedule.ts'], creates: [], closure: { closure: ['contract/factory.json', 'scripts/window/beat-reader.ts'], ownerPlan: [{ path: '.claude/hooks/eddies.mjs', plan: 'owner-patch' as const }] } }
    expect(pathsOutsideTheClosure(scope, [], ['pnpm-workspace.yaml', 'contract/factory.json', '.claude/hooks/eddies.mjs', 'contract/ratchet.json', 'scripts/window/beat-schedule.ts', 'scripts/window/beat-reader.ts'])).toEqual(['pnpm-workspace.yaml', 'contract/factory.json', '.claude/hooks/eddies.mjs', 'contract/ratchet.json'])
    expect(pathsOutsideTheClosure({ ...scope, closure: null }, ['scripts/window/beat-reader.ts'], ['scripts/window/beat-reader.ts'])).toEqual([])
  })

  it('names the paths a wait text carries, and the replay keeps only the tracked ones', () => {
    expect(namedPathsIn('left changes to scripts/core/events/events.ts, scripts/core/queue.ts, outside the touches')).toEqual(['scripts/core/events/events.ts', 'scripts/core/queue.ts'])
    expect(trackedPathsIn('may this card edit core/db.ts, ./events.js or .construct/eddies.d/x.json')).toEqual(['scripts/core/db.ts'])
  })
})
