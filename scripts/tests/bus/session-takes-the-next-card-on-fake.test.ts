import type { DatabaseSync as Database } from 'node:sqlite'
import type { ChildExit, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { NextCardContender, NextCardDecision } from '../../nodes/launch/overlap.js'
import type { SessionSpec } from '../../ports/client/contract.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { CARD_ADMITTED, CARD_STARTED, MERGE_DONE, PR_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { SessionTaking, ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { EXIT_AT_CONTEXT_LINE, EXIT_NO_COMPATIBLE_CARD, nextCardDecision } from '../../nodes/launch/overlap.js'
import { claudeClient } from '../client/claude-client.js'
import { busOnFakeStore, COMPLETED, LEASED } from './bus-fake.js'

const { openBus, appendEvent, queueTask, leaseNext, completeTask, unmergedDependenciesOf } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-12-17T00:00:00.000Z'
const WORKER = 'worker:launch:node-1'
const QUEUED = 'queued'
const FIRST_PR = 9001

const FIRST = 2701
const COMPATIBLE = 2702
const COLLIDING = 2703
const UNRELATED = 2704
const UNMET = 2705
const MERGED = 2798
const OPEN = 2799

const LAUNCH_WORKER = 'scripts/nodes/launch/launch-worker.ts'
const OVERLAP = 'scripts/nodes/launch/overlap.ts'
const PROMPT = 'scripts/nodes/launch/prompt.ts'
const OTHER_MODULE = 'src/cli.ts'

interface Spawned { cwd: string, args: string[], exit: ChildExit }
interface Asked { ending: number, queued: number[], decision: NextCardDecision }
interface Pull { pr: number, cardId: number, worktree: string, branch: string }
interface Session { cardId: number, session: string, worktree: string, branch: string }

const open: Database[] = []

afterEach(() => {
  for (const db of open.splice(0))
    db.close()
})

function treeOf(cardId: number): string {
  return `/trees/mc-${cardId}`
}

function branchOf(cardId: number): string {
  return `feat/card-${cardId}`
}

class FakeShift {
  readonly db = openBus(':memory:')
  readonly spawned: Spawned[] = []
  readonly invoked: SessionSpec[] = []
  readonly carried: string[][] = []
  readonly asked: Asked[] = []
  private readonly atTheLine = new Set<string>()
  private readonly taking: SessionTaking

  constructor() {
    open.push(this.db)
    const starter = new ShiftCardStarter({ launchDir: '/launch', treePr: 'tree-pr' }, this.ports(), {})
    this.taking = new SessionTaking(starter, (ending, cardId) => this.decide(ending, cardId), Date.now)
  }

  admit(cardId: number, touches: string[], depends: number[] = []): void {
    const named = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
    const text = parkingFileText({ card: `#${cardId} card-${cardId} [implement/launch/S/cheap/auto] · depends ${named} · blocks —`, branch: branchOf(cardId), touches, continue: 'auto', who: 'shift', body: `Do card ${cardId}.` })
    const admission = `admission-${cardId}`
    this.record(CARD_ADMITTED, cardId, { admission, depends, text })
    queueTask(this.db, TS, { queue: 'launch', cardId, generation: admission })
  }

  merge(cardId: number): void {
    this.record(MERGE_DONE, cardId, {})
  }

  reachContextLine(session: string): void {
    this.atTheLine.add(session)
  }

  launchNext(): Session | null {
    const lease = leaseNext(this.db, [], TS, 'launch', WORKER)
    if (lease === null)
      return null
    const start = this.taking.start({ cardId: lease.cardId, lane: null })
    if (start.kind !== 'started')
      throw new Error(`refused: ${start.denial.detail}`)
    const { session, worktree, branch } = start.card
    completeTask(this.db, { appendedOnCard: (db, event) => appendEvent(db, event) }, TS, lease, [
      { ts: TS, type: CARD_STARTED, actor: WORKER, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${lease.cardId}`, payload: { session, worktree, branch }, legacy: false },
    ])
    return { cardId: lease.cardId, session, worktree, branch }
  }

  endLastSession(): void {
    const ended = this.spawned.at(-1)!
    const [, cardId, worktree] = /tree-pr (\d+) '?([^' ]+)/.exec(ended.args[1]!) ?? []
    const started = this.payloads(CARD_STARTED).find(each => each.worktree === worktree)
    this.record(PR_OPENED, Number(cardId), { pr: FIRST_PR + this.pulls().length, worktree, branch: started?.branch })
    ended.exit(0, null)
  }

  pulls(): Pull[] {
    return this.payloads(PR_OPENED) as unknown as Pull[]
  }

  launchStates(): Record<number, string> {
    return Object.fromEntries(this.launchRows().map(row => [row.card_id, row.state]))
  }

  resumes(at: number, session: string): boolean {
    const spec = this.invoked[at]!
    return spec.kind === 'resume' && spec.session === session && this.spawned[at]!.args.includes(session)
  }

  private record(type: typeof CARD_ADMITTED | typeof MERGE_DONE | typeof PR_OPENED, cardId: number, payload: Record<string, unknown>): void {
    appendEvent(this.db, { ts: TS, type, actor: 'netwatch', cardId, pr: typeof payload.pr === 'number' ? payload.pr : null, head: null, dedupeKey: `${type}:${cardId}`, payload, legacy: false })
  }

  private payloads(type: string): Record<string, unknown>[] {
    const rows = this.db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(type) as { card_id: number, payload: string }[]
    return rows.map(row => ({ ...JSON.parse(row.payload) as Record<string, unknown>, cardId: row.card_id }))
  }

  private launchRows(): { card_id: number, state: string }[] {
    return this.db.prepare('SELECT card_id, state FROM tasks WHERE queue = \'launch\' ORDER BY id').all() as { card_id: number, state: string }[]
  }

  private textOf(cardId: number): string | null {
    return (this.payloads(CARD_ADMITTED).find(each => each.cardId === cardId)?.text as string | undefined) ?? null
  }

  private lifeOf(cardId: number): NextCardContender {
    const parsed = parseParkingFile(`${cardId}.md`, this.textOf(cardId) ?? '')
    if (parsed.kind === 'refused')
      throw new Error(parsed.reason)
    return { cardId, task: parsed.parked.task, depends: unmergedDependenciesOf(this.db, [], cardId) }
  }

  private decide(ending: StartedCard, endingCardId: number): NextCardDecision {
    const queued = this.launchRows().filter(row => row.state === QUEUED || row.state === LEASED).map(row => row.card_id)
    const decision = nextCardDecision({
      ending: endingCardId,
      lives: new Map([endingCardId, ...queued].map(cardId => [cardId, this.lifeOf(cardId)])),
      queued: queued.map(cardId => ({ cardId, hold: { kind: 'launching' } })),
      atContextLine: this.atTheLine.has(ending.session),
      unsatisfied: depends => depends,
      narrow: touches => touches,
    })
    this.asked.push({ ending: endingCardId, queued, decision })
    return decision
  }

  private ports(): StarterPorts {
    let uuids = 0
    return {
      client: {
        ...claudeClient,
        invocation: (spec) => {
          this.invoked.push(spec)
          return claudeClient.invocation(spec)
        },
      },
      read: cardId => this.textOf(cardId),
      cut: task => treeOf(task.card.id),
      base: () => 'b'.repeat(40),
      spawnDetached: (run) => {
        this.spawned.push({ cwd: run.cwd, args: run.args, exit: run.ended ?? (() => {}) })
        return 4000 + this.spawned.length
      },
      pgidOf: pid => pid,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => `fresh-${++uuids}`,
      envOf: () => ({}),
      prompt: task => task.body,
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
      freshen: () => ({ kind: 'kept', why: 'the fake tree is not a git tree' }),
      carry: (session, from, to) => {
        this.carried.push([session, from, to])
        return true
      },
    }
  }
}

describe('on the bus fake a session takes the next compatible card', () => {
  it('one session does two compatible queued cards, each in its own tree, branch and pull request, and ends with the queue', () => {
    const shift = new FakeShift()
    shift.merge(MERGED)
    shift.admit(FIRST, [LAUNCH_WORKER])
    shift.admit(COMPATIBLE, [OVERLAP], [MERGED])

    const first = shift.launchNext()!
    shift.endLastSession()
    const second = shift.launchNext()!
    shift.endLastSession()

    expect(first).toEqual({ cardId: FIRST, session: 'fresh-1', worktree: treeOf(FIRST), branch: branchOf(FIRST) })
    expect(second).toEqual({ cardId: COMPATIBLE, session: first.session, worktree: treeOf(COMPATIBLE), branch: branchOf(COMPATIBLE) })
    expect(shift.asked).toEqual([{ ending: FIRST, queued: [COMPATIBLE], decision: { kind: 'continue', cardId: COMPATIBLE } }])
    expect(shift.carried).toEqual([[first.session, treeOf(FIRST), treeOf(COMPATIBLE)]])
    expect(shift.spawned.map(each => each.cwd)).toEqual([treeOf(FIRST), treeOf(COMPATIBLE)])
    expect([shift.resumes(0, first.session), shift.resumes(1, first.session)]).toEqual([false, true])
    expect(shift.spawned[1]!.args.join(' ')).toContain(`Do card ${COMPATIBLE}.`)
    expect(shift.pulls()).toEqual([
      { pr: FIRST_PR, cardId: FIRST, worktree: treeOf(FIRST), branch: branchOf(FIRST) },
      { pr: FIRST_PR + 1, cardId: COMPATIBLE, worktree: treeOf(COMPATIBLE), branch: branchOf(COMPATIBLE) },
    ])
    expect(shift.launchStates()).toEqual({ [FIRST]: COMPLETED, [COMPATIBLE]: COMPLETED })
    expect(shift.launchNext()).toBeNull()
    expect(shift.spawned).toHaveLength(2)
  })

  it.each([
    ['collides on a file', COLLIDING, [LAUNCH_WORKER], []],
    ['is in an unrelated module', UNRELATED, [OTHER_MODULE], []],
    ['has an unmet depends', UNMET, [PROMPT], [OPEN]],
  ])('the session ends when the only queued card %s, and that card gets a fresh session', (_why, cardId, touches, depends) => {
    const shift = new FakeShift()
    shift.admit(FIRST, [LAUNCH_WORKER])
    shift.admit(cardId, touches, depends)

    const first = shift.launchNext()!
    shift.endLastSession()
    const next = shift.launchNext()!

    expect(shift.asked).toEqual([{ ending: FIRST, queued: [cardId], decision: { kind: 'exit', reason: EXIT_NO_COMPATIBLE_CARD } }])
    expect(next).toEqual({ cardId, session: 'fresh-2', worktree: treeOf(cardId), branch: branchOf(cardId) })
    expect(shift.resumes(1, first.session)).toBe(false)
    expect(shift.carried).toEqual([])
  })

  it('the session ends at the context line even with a compatible card queued, and that card gets a fresh session', () => {
    const shift = new FakeShift()
    shift.admit(FIRST, [LAUNCH_WORKER])
    shift.admit(COMPATIBLE, [OVERLAP])

    const first = shift.launchNext()!
    shift.reachContextLine(first.session)
    shift.endLastSession()
    const next = shift.launchNext()!

    expect(shift.asked).toEqual([{ ending: FIRST, queued: [COMPATIBLE], decision: { kind: 'exit', reason: EXIT_AT_CONTEXT_LINE } }])
    expect(next).toEqual({ cardId: COMPATIBLE, session: 'fresh-2', worktree: treeOf(COMPATIBLE), branch: branchOf(COMPATIBLE) })
    expect(shift.resumes(1, first.session)).toBe(false)
    expect(shift.carried).toEqual([])
  })
})
