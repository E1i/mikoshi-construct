import type { StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { ProcessControl } from '../../../nodes/restart/chain-process.js'
import type { RequestOutcome, RequestTools } from '../../../window/window-requests.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { IN_REVIEW_CARD, RUNNING_CARD } from '../../../core/card/card-automaton.js'
import { ownerMoveCommand } from '../../../core/command-registry/owner-commands.js'
import { OWNER } from '../../../core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_HELD, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, PR_OBSERVED, PR_OPENED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { MachineSessions } from '../../../core/quality/machine-sessions.js'
import { holdReason, startHold } from '../../../nodes/launch/launch-holds.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { sayToOwnerChannel } from '../../../owner/channel.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { requestOf } from '../../../window/window-requests.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, windowRequestBusOnFakeStore } from '../../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../../bus/merge-bench.js'
import { requestFromWindow, WindowRequests } from '../../bus/window-requests-on.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 248
const NEIGHBOUR = 249
const PR = 1248
const SHARED = 'src/shared.ts'
const SESSION = 's-248'
const PID = 24039
const LANES = 3
const MACHINE_CORES = 16
const HEAD = 'c'.repeat(40)

interface Room {
  bench: MergeBench
  root: string
  live: Set<number>
  killed: number[]
}

const rooms: Room[] = []

afterEach(() => {
  for (const made of rooms.splice(0)) {
    made.bench.close()
    rmSync(made.root, { recursive: true, force: true })
  }
})

function now(made: Room): string {
  return made.bench.clock.now().toISOString()
}

function record(made: Room, type: string, cardId: number, payload: Record<string, unknown>, { pr = null, head = null, legacy = false }: { pr?: number | null, head?: string | null, legacy?: boolean } = {}): void {
  appendEvent(made.bench.db, { ts: now(made), type, actor: type === CARD_HELD ? OWNER : 'worker:launch:node-1', cardId, pr, head, dedupeKey: `${type}:${cardId}:gone-session`, payload, legacy })
  reduce(made.bench.db, 'pending', projectionsOnTheFake())
}

function admitted(made: Room, cardId: number): void {
  const text = `card: #${cardId} card-${cardId} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: ${SHARED}\ncontinue: auto\nwho: shift\n\nDo the thing.\n`
  record(made, CARD_ADMITTED, cardId, { card: `#${cardId}`, lane: `lane-${cardId - CARD + 1}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text) })
}

function runningCard(process: 'live' | 'gone'): Room {
  const made: Room = { bench: mergeBench(), root: mkdtempSync(path.join(tmpdir(), 'gone-session-')), live: new Set(process === 'live' ? [PID] : []), killed: [] }
  rooms.push(made)
  admitted(made, CARD)
  record(made, CARD_STARTED, CARD, { session: SESSION, worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: PID, pgid: PID, contour: 'cheap' })
  admitted(made, NEIGHBOUR)
  queueTask(made.bench.db, now(made), { queue: 'launch', cardId: NEIGHBOUR, generation: `admission-${NEIGHBOUR}` })
  return made
}

function heldByTheOwner(made: Room): void {
  record(made, CARD_HELD, CARD, { request: 1, reason: 'the owner reads it first' })
}

function pullRequestInTheLegacyJournal(made: Room): void {
  record(made, PR_OPENED, CARD, { pr: PR }, { pr: PR, legacy: true })
  expect(cardBusOnTheFake(made.bench.db).cardsAmong([CARD]).get(CARD)?.state).toBe(RUNNING_CARD)
}

function pullRequestInReview(made: Room): void {
  record(made, PR_OBSERVED, CARD, { card_id: CARD, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, paths: [SHARED], pathsTruncated: false }, { pr: PR, head: HEAD })
  expect(cardBusOnTheFake(made.bench.db).cardsAmong([CARD]).get(CARD)?.state).toBe(IN_REVIEW_CARD)
}

function launchPass(made: Room): number[] {
  const refuse = (): never => {
    throw new Error('a stopped card starts no session')
  }
  const processes = processesOf(made)
  const starter = {
    start: refuse,
    stop: (card: StartedCard) => {
      made.killed.push(card.pid)
      made.live.delete(card.pid)
    },
  }
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.bench.db, starter, continuer: { continueFrom: refuse }, clock: made.bench.clock.now, session: 'node-1', mode: 'live', env: {}, processes, pidAlive: pid => made.live.has(pid), collected: () => null, handedOff: () => true, resulted: () => true, machine: idleMachine(made), disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const stopped = node.stopOverdue()
  reduce(made.bench.db, 'pending', projectionsOnTheFake())
  return stopped
}

function idleMachine(made: Room): MachineSessions {
  return new MachineSessions(path.join(made.root, 'machine'), () => false, MACHINE_CORES)
}

function processesOf(made: Room): ProcessControl {
  return { commandLine: pid => made.live.has(pid) ? `session ${SESSION}` : null, signalGroup: () => {} }
}

function ownerStops(made: Room, reason: string | null = null, given: Pick<RequestTools, 'processes'> = { processes: processesOf(made) }): RequestOutcome {
  const refuse = (): never => {
    throw new Error('the owner stop calls no other tool')
  }
  const channel = path.join(made.root, 'owner-answers')
  sayToOwnerChannel(channel, ownerMoveCommand('stop', CARD), made.bench.clock.now())
  const request = requestOf(['owner.stop', '--card', String(CARD), ...(reason === null ? [] : ['--reason', reason])])
  requestFromWindow(WINDOW_REQUEST_BUS, made.bench.db, now(made), 'window-1', request!)
  const [outcome] = new WindowRequests(made.bench.db, made.bench.clock.now, { treeOf: refuse, exists: existsSync, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: () => null, closePr: refuse, closeDropped: () => [], ...given }, WINDOW_REQUEST_BUS, channel, () => null, made.root, made.bench.gitHub.client).run()
  reduce(made.bench.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function neighbourHold(made: Room): string | null {
  const hold = startHold(LAUNCH_BUS.launches(made.bench.db), NEIGHBOUR, LANES, idleMachine(made), made.bench.clock.now().getTime(), [])
  return hold === null ? null : holdReason(hold)
}

const ENDED_WITHOUT_A_SIGNAL = expect.objectContaining({ session: SESSION, pgid: PID, stopped: false })

describe('an owner stop on a running card', () => {
  it('an owner stop on a held running card whose process is gone ends its session on the next pass', () => {
    const made = runningCard('gone')
    heldByTheOwner(made)
    expect(neighbourHold(made)).toContain(`#${CARD}`)

    expect(ownerStops(made)).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toEqual([ENDED_WITHOUT_A_SIGNAL])
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining('the owner stopped the card') })])
    expect(eventsOf(made.bench.db, CARD_WAITING)).toEqual([])
    expect(neighbourHold(made)).toBeNull()
  })

  it('an owner stop with no processes in its tools is refused in words', () => {
    const made = runningCard('live')

    const outcome = ownerStops(made, 'the round went wrong', {})

    expect(outcome.kind).toBe('refused')
    expect(outcome.detail).toContain('this bus was built with no tool to read and signal the processes of a session')
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toEqual([])
    expect(made.live).toEqual(new Set([PID]))
  })

  it('an owner stop on a live session still stops the live process', () => {
    const made = runningCard('live')

    expect(ownerStops(made)).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(made.killed).toEqual([PID])
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`the owner stopped card #${CARD} session ${SESSION}`) })])
  })

  it('an owner stop with a reason ends a gone session as one without a reason does', () => {
    const made = runningCard('gone')

    expect(ownerStops(made, 'the session is dead')).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toEqual([ENDED_WITHOUT_A_SIGNAL])
  })

  it('an owner stop ends a gone session that has a pull request after its start', () => {
    const made = runningCard('gone')
    pullRequestInTheLegacyJournal(made)

    expect(ownerStops(made)).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toEqual([ENDED_WITHOUT_A_SIGNAL])
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toHaveLength(1)
  })

  it('an owner stop on a gone session of a card in review ends the session and leaves the review', () => {
    const made = runningCard('gone')
    pullRequestInReview(made)

    expect(ownerStops(made)).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toEqual([ENDED_WITHOUT_A_SIGNAL])
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toEqual([])
  })

  it('a second pass after the owner stop records nothing more', () => {
    const made = runningCard('gone')
    ownerStops(made)
    launchPass(made)

    expect(launchPass(made)).toEqual([])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toHaveLength(1)
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toHaveLength(1)
  })
})

describe('a running card whose process died with a pull request and no owner stop', () => {
  it('a pass records the end of the session once and stops no card', () => {
    const made = runningCard('gone')
    pullRequestInTheLegacyJournal(made)

    expect(launchPass(made)).toEqual([])
    expect(launchPass(made)).toEqual([])

    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toEqual([ENDED_WITHOUT_A_SIGNAL])
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.bench.db, CARD_CONTINUED)).toEqual([])
  })

  it('an owner stop after the recorded end is accepted and stops the card', () => {
    const made = runningCard('gone')
    pullRequestInTheLegacyJournal(made)
    launchPass(made)

    expect(ownerStops(made)).toMatchObject({ kind: 'done' })

    expect(launchPass(made)).toEqual([CARD])
    expect(eventsOf(made.bench.db, CARD_SESSION_ENDED)).toHaveLength(1)
    expect(eventsOf(made.bench.db, CARD_STOPPED)).toHaveLength(1)
  })
})
