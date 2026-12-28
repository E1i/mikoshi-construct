/* eslint-disable test/prefer-lowercase-title -- card #3205 asks each title to start with the id of its mutation */
import type { DatabaseSync } from 'node:sqlite'
import type { QueuedTask } from '../../../core/queue.js'
import type { TimedShell, TimedShellResult, WitnessTrees } from '../../../nodes/witness/witness-executor.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent, openBus } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CHILD_ENDED, CHILD_STARTED, MAIN_ADVANCED, NODE_EQUIVALENCE, OWNER_WAIT_OPENED, POLICY_DENIED, PR_OBSERVED, REJECTED, SESSION_HEARTBEAT, TASK_ENQUEUED, WITNESS_PHASE, WITNESS_RECORDED, WORKER_STARTED } from '../../../core/events/events.js'
import { RENEW_MS } from '../../../core/lease.js'
import { FAILURES_TO_STOP, keyOf, LEASE_MS, queueTask } from '../../../core/queue.js'
import { reduce } from '../../../core/reducer.js'
import { WITNESS_REASON } from '../../../policy/witness-denial.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE } from '../../../ports/bus-process-flags.js'
import { busProjections } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { STAMP_ENV } from '../../../supervisor/stamp.js'
import { WitnessNode } from '../nodes-over-their-bus.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const WITNESS_ROOT = 'scripts/nodes/witness/witness-root.ts'
const TS = '2026-12-26T10:00:00.000Z'
const LONG_BEFORE = '2026-12-25T10:00:00.000Z'
const CARD = 3205
const OTHER_CARD = 3206
const PR = 2661
const MAIN = 'a'.repeat(40)
const SESSION = 'mutations'
const ACTOR = `worker:witness:${SESSION}`
const PID = 2 ** 30
const INSTANCE = 'instance-of-the-test'
const GENERATION = 'generation-of-the-test'
const COMMAND = 'test -f done.txt'
const TOOL = 'tool'
const HOST_KILLED = 137
const ON_MAIN: QueuedTask = { queue: 'witness', cardId: CARD, head: MAIN }
const GREEN_RUN: TimedShellResult = { status: 0, output: '', signal: null, timedOut: false }

const roots: string[] = []
const dbs: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'witness-mutations-')))
  roots.push(root)
  return root
}

interface Happened {
  type: string
  cardId?: number | null
  pr?: number
  head?: string
  key?: string
  ts?: string
  actor?: string
  payload: Record<string, unknown>
}

class Bus {
  readonly db = openBus(path.join(scratch(), 'bus.db'))

  constructor() {
    dbs.push(this.db)
  }

  happened({ type, cardId = CARD, pr, head, key = type, ts = TS, actor = 'worker:launch:1', payload }: Happened): void {
    expect(appendEvent(this.db, { ts, type, actor, cardId, pr: pr ?? null, head: head ?? null, dedupeKey: `${type}:${cardId ?? '-'}:${key}`, payload, legacy: false })).toBe(true)
    reduce(this.db, 'pending', busProjections())
    expect(this.held(REJECTED)).toEqual([])
  }

  admitted(cardId: number = CARD, command: string | null = COMMAND): void {
    const witnesses = command === null ? '' : `\n\nWitnesses:\n- \`${command}\` exits 0; red on main`
    const text = parkingFileText({ card: `#${cardId} witnessed [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/witnessed-${cardId}`, touches: ['done.txt'], continue: 'stop', who: 'shift', body: `Write done.txt.${witnesses}` })
    this.happened({ type: CARD_ADMITTED, cardId, actor: 'worker:intake:by-hand', payload: { card: `#${cardId}`, lane: `lane-${cardId}`, text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) } })
  }

  sessionRan(cardId: number): void {
    this.happened({ type: CARD_STARTED, cardId, payload: { session: `session-${cardId}`, branch: `feat/witnessed-${cardId}` } })
    this.happened({ type: CARD_SESSION_ENDED, cardId, payload: { session: `session-${cardId}`, stopped: false, detail: 'the session exited' } })
  }

  mainAt(sha: string): void {
    this.happened({ type: MAIN_ADVANCED, cardId: null, actor: 'netwatch', payload: { sha, touches_mechanics: false } })
  }

  draftObserved(head: string): void {
    this.happened({ type: PR_OBSERVED, pr: PR, head, actor: 'netwatch', payload: { card_id: CARD, base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: true, body_sha: 'b'.repeat(64) } })
  }

  queued(task: QueuedTask): void {
    expect(queueTask(this.db, TS, task)).toBe(true)
  }

  held(type: string): Record<string, unknown>[] {
    const rows = this.db.prepare('SELECT actor, card_id, payload FROM events WHERE type = ? ORDER BY id').all(type) as { actor: string, card_id: number | null, payload: string }[]
    return rows.map(({ actor, card_id, payload }) => ({ actor, card_id, ...JSON.parse(payload) as Record<string, unknown> }))
  }

  cardsQueued(): unknown[] {
    return this.held(TASK_ENQUEUED).map(task => task.card_id)
  }
}

function admittedCard(command: string = COMMAND): Bus {
  const bus = new Bus()
  bus.admitted(CARD, command)
  return bus
}

function treesAt(tree: string, base: string = MAIN): WitnessTrees {
  return { baseOf: async () => base, withTree: async (_base, run) => run(tree) }
}

interface Given {
  shell?: TimedShell
  trees?: WitnessTrees
  env?: NodeJS.ProcessEnv
}

class ScopedWitnessNode extends WitnessNode {
  detectedInTheScopeOf(cardId: number): void {
    this.detectOn({ id: 1, ts: TS, type: MAIN_ADVANCED, card_id: null, pr: null, head: null, dedupe_key: 'scoped', payload: '{}' }, { cardId })
  }
}

function nodeOn(bus: Bus, { shell = childEnding(GREEN_RUN), trees = treesAt(scratch()), env = {} }: Given = {}): ScopedWitnessNode {
  return new ScopedWitnessNode({ silentMs: SILENT_MS, db: bus.db, clock: () => new Date(TS), session: SESSION, mode: 'live', env, shell, trees })
}

async function oneTurnOf(node: WitnessNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function childEnding(result: TimedShellResult): TimedShell {
  return async (_command, _cwd, _timeoutMs, started) => {
    started?.(PID)
    return result
  }
}

function treeWithALauncher(): string {
  const tree = scratch()
  const bin = path.join(tree, 'node_modules', '.bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(path.join(bin, TOOL), '#!/bin/sh\n')
  chmodSync(path.join(bin, TOOL), 0o755)
  return tree
}

async function launcherKilledTwice(bus: Bus): Promise<void> {
  bus.queued(ON_MAIN)
  await oneTurnOf(nodeOn(bus, { shell: childEnding({ ...GREEN_RUN, status: HOST_KILLED }), trees: treesAt(treeWithALauncher()) }))
}

function repositoryOfTwoCommits(): { repo: string, first: string, second: string } {
  const repo = scratch()
  const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  const commit = (file: string): string => {
    writeFileSync(path.join(repo, file), `${file}\n`)
    git('add', file)
    git('commit', '-q', '-m', file)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  return { repo, first: commit('README.md'), second: commit('done.txt') }
}

describe('the witness node over its own bus', () => {
  it('M1: a card with an open pull request of its own is not closed on main', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    bus.draftObserved('c'.repeat(40))
    await oneTurnOf(nodeOn(bus))
    expect(bus.held(WITNESS_RECORDED)).toMatchObject([{ card_id: CARD, verdict: 'green', base: MAIN }])
    expect(bus.held(CARD_CLOSED)).toEqual([])
  })

  it('M2: a killed launcher opens its own owner wait when the same wait of a dropped card is closed', async () => {
    const bus = admittedCard(`pnpm exec ${TOOL}`)
    bus.admitted(OTHER_CARD)
    bus.happened({ type: OWNER_WAIT_OPENED, cardId: OTHER_CARD, payload: { id: 'Q1', need: 'command', text: 'the launcher was killed', command: `pnpm exec ${TOOL} --version`, card: OTHER_CARD, lift: { on: ['owner-answer'] } } })
    bus.happened({ type: CARD_DROPPED, cardId: OTHER_CARD, actor: 'owner', payload: { lane: 'dropped' } })
    await launcherKilledTwice(bus)
    expect(bus.held(OWNER_WAIT_OPENED).map(({ id, card_id }) => ({ id, card_id }))).toEqual([{ id: 'Q1', card_id: OTHER_CARD }, { id: 'Q2', card_id: CARD }])
  })

  it('M3: the bus holds the start of the child that ran the witness', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    await oneTurnOf(nodeOn(bus))
    expect(bus.held(CHILD_STARTED)).toMatchObject([{ actor: ACTOR, mode: 'child', pid: PID, kind: 'witness', task_key: keyOf(ON_MAIN) }])
  })

  it('M4: the bus holds the end of the child that ran the witness', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    await oneTurnOf(nodeOn(bus, { shell: childEnding({ ...GREEN_RUN, status: 3 }) }))
    expect(bus.held(CHILD_ENDED)).toMatchObject([{ actor: ACTOR, pid: PID, task_key: keyOf(ON_MAIN), exit: 3, signal: null }])
  })

  it('M5: a launcher the host killed twice opens the owner wait of the card', async () => {
    const bus = admittedCard(`pnpm exec ${TOOL}`)
    await launcherKilledTwice(bus)
    expect(bus.held(OWNER_WAIT_OPENED)).toMatchObject([{ actor: ACTOR, card_id: CARD, need: 'command', command: `pnpm exec ${TOOL} --version`, lift: { on: ['owner-answer'] } }])
  })

  it('M6: the bus holds the phase step of the witness', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    await oneTurnOf(nodeOn(bus))
    expect(bus.held(WITNESS_PHASE)).toMatchObject([{ actor: ACTOR, card_id: CARD, phase: 'head', witness: 'W1', task_key: keyOf(ON_MAIN) }])
  })

  it('M7: the child gets a time limit that ends before the lease does', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    const limits: number[] = []
    await oneTurnOf(nodeOn(bus, { shell: async (_command, _cwd, timeoutMs) => {
      limits.push(timeoutMs)
      return GREEN_RUN
    } }))
    expect(limits).toEqual([LEASE_MS - RENEW_MS])
  })

  it('M8: a witness that never ran stops its card once the last beat of the task is older than the silence', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    bus.happened({ type: SESSION_HEARTBEAT, ts: LONG_BEFORE, payload: { session: SESSION, task_key: keyOf(ON_MAIN), lease_gen: 1 } })
    for (let failure = 0; failure < FAILURES_TO_STOP; failure += 1)
      await oneTurnOf(nodeOn(bus, { shell: childEnding({ ...GREEN_RUN, status: null, timedOut: true }) }))
    expect(bus.held(CARD_STOPPED)).toMatchObject([{ actor: ACTOR, card_id: CARD, reason: 'fault', detail: expect.stringContaining('witness_unrun') as unknown }])
  })

  it('M9: a task keyed on a denied base is judged on that base', async () => {
    const { repo, first, second } = repositoryOfTwoCommits()
    const bus = admittedCard()
    bus.draftObserved(second)
    bus.happened({ type: POLICY_DENIED, pr: PR, head: second, actor: 'policy', payload: { command: 'merge', kind: 'policy', rule: WITNESS_REASON, reason: WITNESS_REASON, base: first, detail: 'no witness on this base' } })
    await oneTurnOf(nodeOn(bus, { trees: treesAt(repo, second) }))
    expect(bus.held(WITNESS_RECORDED)).toMatchObject([{ card_id: CARD, head: second, base: first }])
  })

  it('M10: a card on main that names no witness is not queued', async () => {
    const bus = admittedCard()
    bus.admitted(OTHER_CARD, null)
    bus.sessionRan(CARD)
    bus.sessionRan(OTHER_CARD)
    bus.mainAt(MAIN)
    await oneTurnOf(nodeOn(bus))
    expect(bus.cardsQueued()).toEqual([CARD])
  })

  it('M11: the child is recorded under the instance and the generation of the environment the node was given', async () => {
    const bus = admittedCard()
    bus.queued(ON_MAIN)
    await oneTurnOf(nodeOn(bus, { env: { [INSTANCE_VARIABLE]: INSTANCE, [GENERATION_VARIABLE]: GENERATION } }))
    expect(bus.held(CHILD_STARTED)).toMatchObject([{ instance: INSTANCE, generation: GENERATION }])
  })

  it('M12: the bus holds the start of the node under its session', async () => {
    const bus = new Bus()
    await oneTurnOf(nodeOn(bus))
    expect(bus.held(WORKER_STARTED)).toMatchObject([{ actor: ACTOR, worker: ACTOR }])
  })

  it('M13: the node finds the same task by its own detection and by the derivation', async () => {
    const bus = admittedCard()
    bus.sessionRan(CARD)
    bus.mainAt(MAIN)
    await oneTurnOf(nodeOn(bus))
    expect(bus.held(NODE_EQUIVALENCE)).toMatchObject([{ same: [expect.stringContaining(keyOf(ON_MAIN))], only_node: [], only_derive: [] }])
  })

  it('M14: a node given a scope queues no task outside it', () => {
    const bus = admittedCard()
    bus.admitted(OTHER_CARD)
    bus.sessionRan(CARD)
    bus.sessionRan(OTHER_CARD)
    bus.mainAt(MAIN)
    nodeOn(bus).detectedInTheScopeOf(CARD)
    expect(bus.cardsQueued()).toEqual([CARD])
  })

  it('M15: the file run as a program stamps its log lines with the time', () => {
    const said = execFileSync(process.execPath, ['--import', 'tsx', path.join(REPO_ROOT, WITNESS_ROOT)], { cwd: REPO_ROOT, env: { ...process.env, [STAMP_ENV]: '1' }, encoding: 'utf8' })
    expect(said).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[bus:witness\] switched off/)
  }, 60_000)
})
