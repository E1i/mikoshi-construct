import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OUTSIDE_TOUCHES, QUESTION_AGENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards, all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { WaitLifts } from '../../supervisor/wait-lifts.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, waitLiftPartsOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { decisionsInForceAt } from '../bus/rules-on.js'
import { questionBlock, widening } from '../nodes/question-report.js'

const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const LAUNCH_WIRING = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())

function waitLifts(db: DatabaseSync, clock: () => Date): WaitLifts {
  return new WaitLifts(clock, waitLiftPartsOnFakeStore(Rejection, db, clock, { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (bus, card) => launchGenerationOf(LAUNCH_BUS.launches(bus), card) }))
}

const CARD = 2324
const TOUCHED = 'scripts/a.ts'
const READER = 'scripts/ports/isolation.ts'
const OUTSIDE_QUESTION = `the touches do not cover ${READER}, which reads contract/factory.json; widen them`
const HANDOFF = ['current card: #2324', 'queue: #2324', 'done: x', 'not done: x', 'delegation: none', 'next task: x', 'local decisions: none', 'owner waits: none', 'decisions: none', 'intake tokens: none', 'stop reason: context warn at the third step', 'continue when: now'].join('\n')
const AMEND = 'amend'
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function body(touches: readonly string[]): string {
  return `card: #${CARD} a-card [implement/construct/L/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${touches.join(', ')}\ncontinue: auto\nwho: shift\n\nDo it.\n`
}

function admit(made: MergeBench, key: string, touches: readonly string[], source?: string): void {
  const text = body(touches)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${key}`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: key, text, textSha: textSha(text), ...(source === undefined ? {} : { source }) }, legacy: false })
  reduce(made.db, 'pending', projectionsOnTheFake())
}

class OneStarter implements CardStarter, SessionContinuer {
  started = 0

  constructor(private readonly worktree: string) {}

  start(card: QueuedCard): CardStart {
    this.started += 1
    return { kind: 'started', card: { session: `s-${card.cardId}-${this.started}`, worktree: this.worktree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}

  continueFrom(card: QueuedCard, from: StartedCard): CardStart {
    return { kind: 'started', card: { ...from, session: `s-${card.cardId}-c` } }
  }
}

async function stoppedByTheLaunchNode(): Promise<MergeBench> {
  const made = mergeBench()
  benches.push(made)
  const worktree = scratch('lift-tree-')
  mkdirSync(path.join(worktree, path.dirname(READER)), { recursive: true })
  writeFileSync(path.join(worktree, READER), 'export const map = {}\n')
  const starter = new OneStarter(worktree)
  const report = { text: null as string | null }
  const node = new LaunchNodeOnFakeStore(LAUNCH_WIRING, { silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => true, handedOff: () => report.text !== null, reportOf: () => report.text, machine: new MachineSessions(scratch('lift-machine-'), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  admit(made, 'admission-1', [TOUCHED])
  made.tick()
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
  made.tick()
  report.text = `${HANDOFF}\n${questionBlock(OUTSIDE_QUESTION, { kind: 'outside-touches', paths: [READER], decision: 'D-441' })}\n`
  node.stopOverdue()
  made.tick()
  return made
}

async function stoppedByTheAnswerNode(): Promise<MergeBench> {
  const made = mergeBench()
  benches.push(made)
  const trees = scratch('lift-answer-')
  const ts = made.clock.now().toISOString()
  admit(made, 'admission-1', [TOUCHED])
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT, detail: 'a question' }, legacy: false })
  made.tick()
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, ts, { queue: 'answer', cardId: CARD, stop })
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer: async () => ({ session: 'answer-1', resumed: false, atContextWarn: true, before: sha('a'), after: sha('a'), owner: widening(OUTSIDE_QUESTION, READER) }), ownerMerges: () => readFileSync('architecture/owner-merges.md', 'utf8'), clock: made.clock.now, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [TOUCHED, READER] })
  await executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  made.tick()
  return made
}

function swept(made: MergeBench): string[] {
  const lines = waitLifts(made.db, made.clock.now).step()
  reduce(made.db, 'pending', projectionsOnTheFake())
  return lines.filter(line => line.includes(' lifted: the touches of '))
}

function queuedOfCard(made: MergeBench): string[] {
  return (made.db.prepare(`SELECT task_key FROM tasks WHERE card_id = ? AND state = 'queued' ORDER BY task_key`).all(CARD) as { task_key: string }[]).map(row => row.task_key)
}

const NODES: Record<string, { stopped: () => Promise<MergeBench>, queue: string }> = {
  'the launch node': { stopped: stoppedByTheLaunchNode, queue: 'launch' },
  'the answer node': { stopped: stoppedByTheAnswerNode, queue: 'answer' },
}

describe('an amend covering the paths of an outside-touches stop lifts the stop and queues the card', () => {
  for (const [name, node] of Object.entries(NODES)) {
    it(`a stop of ${name} names its paths as data, an amend that covers only part of it lifts nothing, and one that covers all of it lifts the stop and queues the card once`, async () => {
      const made = await node.stopped()
      const stop = eventsOf(made.db, CARD_STOPPED).at(-1)
      expect(stop).toEqual(expect.objectContaining({ code: OUTSIDE_TOUCHES, paths: expect.arrayContaining([READER]) }))
      expect(swept(made)).toEqual([])
      const before = queuedOfCard(made)

      admit(made, 'admission-2', [TOUCHED, 'scripts/core/other.ts'], AMEND)
      expect(swept(made)).toEqual([])

      admit(made, 'admission-3', [TOUCHED, READER], AMEND)
      const lifted = swept(made)
      expect(lifted).toEqual([expect.stringMatching(new RegExp(`stop \\d+ #${CARD} lifted: the touches of card #${CARD} cover ${READER}; queued: ${node.queue}$`))])
      const queued = queuedOfCard(made).filter(key => !before.includes(key))
      expect(queued).toEqual([expect.stringMatching(new RegExp(`^${node.queue}:${CARD}:`))])
      expect(swept(made)).toEqual([])
    })
  }

  it.each(['Dockerfile', '.claude/a b.md'])('a stop on %s, which no text reader takes for one path, is lifted only by an amend that covers it', (asked) => {
    const made = mergeBench()
    benches.push(made)
    const ts = made.clock.now().toISOString()
    admit(made, 'admission-1', [TOUCHED])
    appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: '/tree', branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
    appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES, paths: [asked], widen: [asked], detail: 'a question' }, legacy: false })
    made.tick()
    admit(made, 'admission-2', [TOUCHED, 'scripts/core/other.ts'], AMEND)
    expect(swept(made)).toEqual([])

    admit(made, 'admission-3', [TOUCHED, asked], AMEND)
    expect(swept(made)).toEqual([expect.stringContaining(`cover ${asked}; queued: launch`)])
  })

  it('a stop the amend covers on a card that is already closed queues nothing', async () => {
    const made = await stoppedByTheAnswerNode()
    made.db.prepare(`UPDATE cards SET state = 'closed' WHERE card_id = ?`).run(CARD)
    const before = queuedOfCard(made)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:late`, payload: { card: `#${CARD}`, lane: 'lane-1', text: body([TOUCHED, READER]), textSha: textSha(body([TOUCHED, READER])), source: AMEND }, legacy: false })
    made.db.prepare(`UPDATE cards SET state = 'closed' WHERE card_id = ?`).run(CARD)
    expect(waitLifts(made.db, made.clock.now).step().filter(line => line.includes(' lifted: the touches of '))).toEqual([])
    expect(queuedOfCard(made)).toEqual(before)
  })
})
