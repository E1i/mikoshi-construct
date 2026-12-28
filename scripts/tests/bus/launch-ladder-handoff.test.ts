import type { Card } from '../../../src/card/grammar.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { ProcessControl } from '../../nodes/restart/chain-process.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, LADDER_APPROVAL } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { constructHome, repoHome, repoIdOf } from '../../core/layout/bus-path.js'
import { HANDOFF_DIR, HANDOFF_DIR_VARIABLE, handoffDirOf } from '../../core/layout/handoff-dir.js'
import { journalPath } from '../../intake/import.js'
import { handoffJournalPath } from '../../ladder/hash.js'
import { briefPathOf, tasksFilePathOf, tasksFileText } from '../../ladder/ladder.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { WITHDRAWN_TO_CHEAP } from '../../nodes/launch/running-sessions.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { cardSessionOverlay, cardSizeIn, sessionEnv } from '../../ports/session.js'
import { HTTPS_ORIGIN_ENV } from '../../ports/tree-publish.js'
import { heartbeatEnv } from '../../supervisor/heartbeat.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { busOnFakeStore, ladderHandoffOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, starterPortsOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const { repoHandoffEnv, repoLadderSteps } = ladderHandoffOnFakeStore({
  variable: HANDOFF_DIR_VARIABLE,
  dirOf: handoffDirOf,
  briefPathOf,
  tasksFilePathOf,
  tasksFileText,
  read: file => existsSync(file) ? readFileSync(file, 'utf8') : null,
  write: (file, text) => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  },
})

const CARD_ID = 1399
const LADDER_TOOLS = ['scripts/ladder/approve.ts', 'scripts/ladder/verdict.ts', 'scripts/ladder/hash.ts', 'scripts/ladder/cleanup.ts', 'scripts/ladder/expect-sample.ts', 'scripts/intake/import.ts']
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const LANE = 'lane-x'
const CARD: Card = { id: CARD_ID, name: 'a-card', kind: 'implement', milestone: 'construct', size: 'M', contour: 'ladder', decision: 'owner', depends: [], blocks: [], line: `#${CARD_ID} a-card [implement/construct/M/ladder/owner] · depends — · blocks —` }
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roomy: DiskReader = () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES })

const roots: string[] = []
const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'launch-ladder-handoff-'))
  roots.push(root)
  return root
}

class LadderStarter implements CardStarter {
  stops: StartedCard[] = []
  constructor(private readonly onStop: () => void = () => {}) {}

  start(card: QueuedCard): CardStart {
    return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, step: 'brief' } }
  }

  stop(card: StartedCard): void {
    this.stops.push(card)
    this.onStop()
  }
}

function admit(made: MergeBench, contour: string, admission: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD_ID, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload: { lane: LANE, decision: 'owner', contour, depends: [], admission }, legacy: false })
}

async function once(node: LaunchNodeOnFakeStore): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupplyOnFakeStore(cardTransitionsOnTheFake()) })
}

function queuedLaunches(made: MergeBench): unknown {
  return made.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'launch' AND card_id = ? AND state = 'queued'`).get(CARD_ID)
}

describe('launch writes the ladder brief through the per-repo handoff resolver', () => {
  it('a repository that is not the owner checkout gets its brief and tasks file under its own repo home, never under ~/.construct/handoff', () => {
    const root = scratch()
    const home = path.join(root, 'home')
    const repo = path.join(root, 'vedeti-memorial')
    mkdirSync(repo, { recursive: true })
    const steps = repoLadderSteps(repo, {}, path.join(root, 'bus.db'), home)
    const task = { card: CARD, touches: [] } as unknown as Parameters<typeof steps.brief>[0]
    const own = path.join(repoHome(home, repoIdOf(repo)), HANDOFF_DIR)

    expect(path.dirname(steps.brief(task))).toBe(own)
    expect(path.dirname(steps.tasksFile(task))).toBe(own)
    expect(steps.brief(task).startsWith(path.join(constructHome(home), HANDOFF_DIR))).toBe(false)
  })

  it('a named handoff directory still wins over the resolver', () => {
    const root = scratch()
    const named = path.join(root, 'named-handoff')
    const steps = repoLadderSteps(path.join(root, 'repo'), { CONSTRUCT_HANDOFF_DIR: named }, path.join(root, 'bus.db'), path.join(root, 'home'))
    const task = { card: CARD, touches: [] } as unknown as Parameters<typeof steps.brief>[0]
    expect(path.dirname(steps.brief(task))).toBe(named)
  })

  it('the launched session carries the resolved handoff directory, so approve, hash, verdict and cleanup read where launch wrote the brief', () => {
    const root = scratch()
    const home = path.join(root, 'home')
    const repo = path.join(root, 'vedeti-memorial')
    mkdirSync(repo, { recursive: true })
    const env = repoHandoffEnv({}, repo, home)
    const steps = repoLadderSteps(repo, env, path.join(root, 'bus.db'), home)
    const task = { card: CARD, touches: [] } as unknown as Parameters<typeof steps.brief>[0]
    const envOfTheSession = starterPortsOnFakeStore({ client: claudeClient, session: { repo, env, originEnv: HTTPS_ORIGIN_ENV, sizeIn: cardSizeIn, overlay: cardSessionOverlay, sessionEnv, heartbeatEnv } }).envOf(CARD_ID)
    expect(envOfTheSession[HANDOFF_DIR_VARIABLE]).toBe(path.join(repoHome(home, repoIdOf(repo)), HANDOFF_DIR))
    expect(envOfTheSession[HANDOFF_DIR_VARIABLE]).toBe(path.dirname(steps.brief(task)))
  })
  it('with the variable unset, the ladder tools resolve the same per-repo handoff directory launch writes to', () => {
    const root = scratch()
    const home = path.join(root, 'home')
    const repo = path.join(root, 'vedeti-memorial')
    mkdirSync(repo, { recursive: true })
    vi.stubEnv(HANDOFF_DIR_VARIABLE, '')
    vi.spyOn(os, 'homedir').mockReturnValue(home)
    vi.spyOn(process, 'cwd').mockReturnValue(repo)
    const own = path.join(repoHome(home, repoIdOf(repo)), HANDOFF_DIR)
    expect(path.dirname(handoffJournalPath())).toBe(own)
    expect(path.dirname(journalPath())).toBe(own)
  })

  it('no ladder tool falls back to ~/.construct/handoff on its own', () => {
    for (const tool of LADDER_TOOLS) {
      const source = readFileSync(path.join(REPO_ROOT, tool), 'utf8')
      expect(source, tool).toContain('defaultHandoffDir()')
      expect(source, tool).not.toMatch(/'\.construct', 'handoff'|constructDir\('handoff'\)|HANDOFF_DIR_VARIABLE\]/)
    }
  })
})

describe('moving a ladder card to cheap releases it', () => {
  it('a ladder card that waits for ladder.approval and is moved to cheap is withdrawn and queues again', async () => {
    const made = mergeBench()
    benches.push(made)
    const gone: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
    const ladder = new LadderStarter()
    const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter: new LadderStarter(), ladder, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: gone, resulted: () => true, disk: roomy, isolation: sandboxed })
    admit(made, 'ladder', 'first')
    made.tick()
    await once(node)
    expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ contour: 'ladder' }])
    made.tick()
    expect(node.stopOverdue()).toEqual([])
    expect(eventsOf(made.db, CARD_WAITING)).toMatchObject([{ reason: LADDER_APPROVAL }])
    expect(queuedLaunches(made)).toEqual({ n: 0 })

    admit(made, 'cheap', 'moved-to-cheap')
    made.tick()
    expect(node.stopOverdue()).toEqual([CARD_ID])
    expect(eventsOf(made.db, CARD_STOPPED)).toMatchObject([{ code: WITHDRAWN_TO_CHEAP }])
    made.tick()
    expect(queuedLaunches(made)).toEqual({ n: 1 })
    expect(node.stopOverdue()).toEqual([])
  })

  it('a running ladder session of a card moved to cheap is stopped, then the card queues again', async () => {
    const made = mergeBench()
    benches.push(made)
    let live = true
    const processes: ProcessControl = { commandLine: () => (live ? `sh -c claude -p --session-id s-${CARD_ID}` : null), signalGroup: () => {} }
    const ladder = new LadderStarter(() => {
      live = false
    })
    const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter: new LadderStarter(), ladder, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    admit(made, 'ladder', 'first')
    made.tick()
    await once(node)
    made.tick()
    expect(node.stopOverdue()).toEqual([])
    expect(ladder.stops).toEqual([])

    admit(made, 'cheap', 'moved-to-cheap')
    made.tick()
    expect(node.stopOverdue()).toEqual([CARD_ID])
    expect(ladder.stops).toHaveLength(1)
    made.tick()
    expect(queuedLaunches(made)).toEqual({ n: 1 })
  })

  it('a ladder card whose latest admission still says ladder is left running', async () => {
    const made = mergeBench()
    benches.push(made)
    const processes: ProcessControl = { commandLine: () => `sh -c claude -p --session-id s-${CARD_ID}`, signalGroup: () => {} }
    const ladder = new LadderStarter()
    const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter: new LadderStarter(), ladder, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes, disk: roomy, isolation: sandboxed })
    admit(made, 'ladder', 'first')
    made.tick()
    await once(node)
    made.tick()
    expect(node.stopOverdue()).toEqual([])
    expect(ladder.stops).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })
})
