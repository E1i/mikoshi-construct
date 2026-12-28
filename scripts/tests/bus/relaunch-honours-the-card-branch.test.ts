import type { CardStart, CardStarter, QueuedCard } from '../../nodes/launch/launch-executor.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 2142
const FIRST_BRANCH = 'feat/foreign-table-sql-closed'
const RECUT_BRANCH = 'feat/foreign-table-sql-closed-recut'
const GREEN_TIMEOUT = 'W1 and W2 pass, typecheck and lint green; prepush timed out at 600 s under load, so nothing was pushed'
const OUTSIDE_RED = 'outside the change: scripts/tests/ci/select.test.ts > holds — Test timed out in 5000ms.; CI judges'

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class BranchStarter implements CardStarter {
  starts: QueuedCard[] = []
  branch = FIRST_BRANCH

  constructor(private readonly worktree: string) {}

  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    return { kind: 'started', card: { session: `s-${card.cardId}-${this.starts.length}`, worktree: card.continueIn?.worktree ?? this.worktree, branch: this.branch, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}
}

function admit(made: MergeBench, branch: string, admission: string): void {
  const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch, touches: ['scripts/nodes/launch/**'], continue: 'auto', who: 'shift', body: 'the card' })
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:${admission}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission, text, textSha: textSha(text) }, legacy: false })
  made.tick()
}

async function relaunched(recut: string | null): Promise<{ starter: BranchStarter, oldTree: string }> {
  const made = mergeBench()
  benches.push(made)
  const machineDir = mkdtempSync(path.join(tmpdir(), 'relaunch-branch-'))
  roots.push(machineDir)
  const oldTree = mkdtempSync(path.join(tmpdir(), 'relaunch-old-tree-'))
  roots.push(oldTree)
  admit(made, FIRST_BRANCH, `admission-${CARD}`)
  const starter = new BranchStarter(oldTree)
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, resulted: () => true, handedOff: () => false, reportOf: () => `#${CARD} a-card\nresult: ${GREEN_TIMEOUT}\n${OUTSIDE_RED}\n`, committed: () => false, greenGate: () => 'a-green-tree', machine: new MachineSessions(machineDir, () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const run = async (): Promise<void> => {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
    made.tick()
  }
  await run()
  expect(node.stopOverdue()).toEqual([CARD])
  made.tick()
  if (recut !== null) {
    admit(made, recut, `recut-${CARD}`)
    starter.branch = recut
  }
  await run()
  return { starter, oldTree }
}

describe('a relaunch of a cheap card whose old tree still stands', () => {
  it('continues on the old tree while the card keeps the branch that tree was cut on', async () => {
    const { starter, oldTree } = await relaunched(null)
    expect(starter.starts.map(card => card.cardId)).toEqual([CARD, CARD])
    expect(starter.starts[1]?.continueIn).toEqual(expect.objectContaining({ worktree: oldTree }))
  })

  it('starts on a fresh tree once the card is re-cut to a new branch', async () => {
    const { starter } = await relaunched(RECUT_BRANCH)
    expect(starter.starts.map(card => card.cardId)).toEqual([CARD, CARD])
    expect(starter.starts[1]?.continueIn).toBeUndefined()
  })
})
