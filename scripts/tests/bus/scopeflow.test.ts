import type { Question, QuestionKind } from '../../core/ports/question.js'
import type { DiskReader } from '../../ports/disk.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_SESSION_ENDED, CARD_STOPPED, OWNER_WAIT_OPENED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { wideningAsked } from '../../nodes/answer/answer-questions.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { ANSWER_NODE } from '../../nodes/node-rows.js'
import { roundsOf } from '../../policy/round-limit-decision.js'
import { cardDecisionCommand, DECISIONS_SCOPE } from '../../policy/shards.js'
import { pathsOutside } from '../../policy/touch-scope.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { shardDecisions } from '../../window/board.js'
import { questionBlock, questionRecord } from '../nodes/question-report.js'
import { stillSilent } from './bound-supervisor.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, openBusWaitOnFakeStore, watchBusOnFakeStore, windowBoardReadsOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake, runInbox, WINDOW_BOARD_PARTS } from './merge-bench.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)
const LAUNCH_WIRING = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const WATCH_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const boardReadsOfTheBus = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(WATCH_BUS, db) })

const roomy: DiskReader = () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES })
const benches: MergeBench[] = []
const trees: string[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  for (const tree of trees.splice(0))
    rmSync(tree, { recursive: true, force: true })
})

function treeHolding(file: string): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'scopeflow-tree-'))
  trees.push(tree)
  mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
  writeFileSync(path.join(tree, file), '')
  return tree
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  return made
}

function admitWith(made: MergeBench, cardId: number, touches: readonly string[], generation: string, creates: readonly string[] = []): number {
  const createsLine = creates.length === 0 ? '' : `creates: ${creates.join(', ')}\n`
  const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: ${touches.join(', ')}\n${createsLine}continue: stop\nwho: shift\n\nDo it.\n`
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${generation}`, payload: { card: `#${cardId}`, lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text), bodySha: generation }, legacy: false })
  return Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function inboxOf(made: MergeBench): string[] {
  reduce(made.db, 'pending', projectionsOnTheFake())
  const out: string[] = []
  runInbox(made.db, line => out.push(line))
  return out
}

function issueWindowShard(made: MergeBench): void {
  const now = made.clock.now()
  appendEvent(made.db, { ts: now.toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-1`, payload: { id: 'ws-1', by: 'Eli', scope: DECISIONS_SCOPE, until: new Date(now.getTime() + 3_600_000).toISOString(), window: 1 }, legacy: false })
}

function ownerStop(made: MergeBench, cardId: number, detail: string, change: Partial<Question> = {}): string {
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:answer:s1', cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${cardId}`, payload: { reason: QUESTION_OWNER, detail }, legacy: false })
  const wait = openBusWait(made.db, cardBusOnTheFake(made.db).closedWaitIds(), ts, 'worker:answer:s1', { need: 'decision', question: questionRecord(detail, { card: cardId, ...change }), command: cardDecisionCommand(cardId), card: cardId })
  reduce(made.db, 'pending', projectionsOnTheFake())
  return wait
}

function windowCloses(made: MergeBench, wait: string, answer: string): string {
  const refuse = (): never => {
    throw new Error('not this request')
  }
  requestFromWindow(WINDOW_REQUEST_BUS, made.db, made.clock.now().toISOString(), 'test', { kind: 'owner.wait.close', id: wait, answer })
  const [outcome] = new WindowRequests(made.db, made.clock.now, { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS).run()
  return outcome!.kind
}

function endedSession(made: MergeBench, cardId: number, committed: boolean, publish: () => void): LaunchNodeOnFakeStore {
  return new LaunchNodeOnFakeStore(LAUNCH_WIRING, { silentMs: SILENT_MS, db: made.db, starter: { start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }), stop: () => {} }, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, resulted: () => true, warned: () => false, committed: () => committed, publish, disk: roomy, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
}

describe('scope questions settle on the bus', () => {
  it('a session needing a file outside touches asks the bus', async () => {
    const made = bench()
    admitWith(made, 1501, ['src/a.ts'], 'body-1')
    made.tick()
    const report = `#1501 card-1501\nresult: stopped before PR\n${questionBlock('may the test be edited?', { kind: 'outside-touches', paths: ['scripts/tests/lint/policy.test.ts'] })}\n`
    const tree = treeHolding('scripts/tests/lint/policy.test.ts')
    const node = new LaunchNodeOnFakeStore(LAUNCH_WIRING, { silentMs: SILENT_MS, db: made.db, starter: { start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: tree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }), stop: () => {} }, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, resulted: () => true, reportOf: () => report, disk: roomy, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
    made.tick()

    expect(node.stopOverdue()).toEqual([1501])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, widen: ['scripts/tests/lint/policy.test.ts'] })])
    made.tick()
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'command', card: 1501, text: expect.stringContaining('card #1501 asks to widen its touches') })])
  })

  it('an amend wakes the answer worker', () => {
    expect(ANSWER_NODE.on).toContain(CARD_ADMITTED)
  })

  it('a touches amend on an open PR spends no round', () => {
    const first = 'a'.repeat(40)
    const fixed = 'b'.repeat(40)
    const reviews = [
      { head: first, verdict: 'changes', card_body: 'body-1' },
      { head: first, verdict: 'changes', card_body: 'body-2' },
      { head: fixed, verdict: 'changes', card_body: 'body-2' },
    ]
    expect(roundsOf(reviews, new Set(['body-2']))).toBe(1)
    expect(roundsOf(reviews, new Set())).toBe(2)
  })

  it('a window amend widening touches to the stopped paths clears the scope stop, and no stop of another kind', () => {
    const detailOf = (cardId: number): string => `scripts/tests/morse/cli.test.ts is outside the touches of #${cardId}`
    const stopOf = (made: MergeBench, cardId: number, kind: QuestionKind): void => {
      const widen = wideningAsked(questionRecord(detailOf(cardId), { kind, paths: ['scripts/tests/morse/cli.test.ts'] }), { touches: ['src/a.ts'], creates: [] }, () => [])
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:answer:s1', cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${cardId}`, payload: { reason: QUESTION_OWNER, detail: detailOf(cardId), ...(widen.length === 0 ? {} : { widen }) }, legacy: false })
    }
    const question = (cardId: number): string => `[bus:inbox] card.stopped question.owner · card #${cardId} · ${detailOf(cardId)}`

    const widened = bench()
    admitWith(widened, 1502, ['src/a.ts'], 'body-1')
    stopOf(widened, 1502, 'outside-touches')
    expect(inboxOf(widened)).toEqual([question(1502)])
    admitWith(widened, 1502, ['src/a.ts', 'scripts/tests/morse/cli.test.ts'], 'body-2')
    expect(inboxOf(widened)).toEqual(['[bus:inbox] the owner inbox is empty'])

    const ofAnotherKind = bench()
    admitWith(ofAnotherKind, 1503, ['src/a.ts'], 'body-1')
    stopOf(ofAnotherKind, 1503, 'agent-question')
    admitWith(ofAnotherKind, 1503, ['src/a.ts', 'scripts/tests/morse/cli.test.ts'], 'body-2')
    expect(inboxOf(ofAnotherKind)).toEqual([question(1503)])

    const elsewhere = bench()
    admitWith(elsewhere, 1504, ['src/a.ts'], 'body-1')
    stopOf(elsewhere, 1504, 'outside-touches')
    admitWith(elsewhere, 1504, ['src/a.ts', 'src/b.ts'], 'body-2')
    expect(inboxOf(elsewhere)).toEqual([question(1504)])
  })

  it('the inbox counts a stopped path covered by a touches glob or a creates entry as the answer executor does', () => {
    const wanted = ['scripts/tests/morse/cli.test.ts']
    const amends: Record<number, { touches: string[], creates: string[], clears: boolean }> = {
      1505: { touches: ['src/a.ts', 'scripts/tests/morse/**'], creates: [], clears: true },
      1506: { touches: ['src/a.ts'], creates: ['scripts/tests/morse/cli.test.ts (plain)'], clears: true },
      1507: { touches: ['src/a.ts'], creates: ['scripts/tests/morse/cli.test.ts'], clears: true },
      1508: { touches: ['src/a.ts', 'scripts/tests/mo/**'], creates: ['scripts/tests/morse/cli.test.tsx'], clears: false },
    }
    for (const [card, amend] of Object.entries(amends)) {
      const cardId = Number(card)
      const made = bench()
      admitWith(made, cardId, ['src/a.ts'], 'body-1')
      appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:answer:s1', cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${cardId}`, payload: { reason: QUESTION_OWNER, detail: 'outside the touches', widen: wanted }, legacy: false })
      admitWith(made, cardId, amend.touches, 'body-2', amend.creates)
      expect(pathsOutside(amend.touches, amend.creates, wanted).length === 0).toBe(amend.clears)
      expect(inboxOf(made).includes('[bus:inbox] the owner inbox is empty')).toBe(amend.clears)
    }
  })

  it('a question carries a widening only by its kind and its paths', () => {
    const scope = { admission: 1, touches: ['src/a.ts'], creates: [] }
    const words = 'the fix needs src/b.ts, outside the touches'
    expect(wideningAsked(questionRecord(words, { paths: ['src/b.ts'] }), scope, () => [])).toEqual([])
    expect(wideningAsked(questionRecord(words, { kind: 'outside-touches', paths: ['src/a.ts', 'src/c.ts'] }), scope, () => [])).toEqual(['src/c.ts'])
  })

  it('under a shard the window answer lifts a question.owner stop and the board shows it as a shard decision', () => {
    const made = bench()
    admitWith(made, 1510, ['src/a.ts'], 'body-1')
    issueWindowShard(made)
    const wait = ownerStop(made, 1510, 'may the retry back off the way src/b.ts does?')
    expect(inboxOf(made)).toHaveLength(1)

    expect(windowCloses(made, wait, '1 back off as src/b.ts does')).toBe('done')
    expect(inboxOf(made)).toEqual(['[bus:inbox] the owner inbox is empty'])
    expect(shardDecisions(boardReadsOfTheBus(made.db))).toEqual([expect.objectContaining({ card: 1510, shard: 'ws-1', wait, answer: 'option 1, yes — back off as src/b.ts does' })])

    const noShard = bench()
    admitWith(noShard, 1511, ['src/a.ts'], 'body-1')
    const closedOnly = ownerStop(noShard, 1511, 'may the retry back off the way src/b.ts does?')
    expect(windowCloses(noShard, closedOnly, '1')).toBe('refused')
    expect(inboxOf(noShard)).toHaveLength(1)
    expect(shardDecisions(boardReadsOfTheBus(noShard.db))).toEqual([])
  })

  it('a question.owner stop on a listed owner path is not lifted by the window', () => {
    const reserved: Partial<Question>[] = [
      { paths: ['architecture/security-invariants.md'] },
      { paths: ['.claude/agents/implementer.md'] },
      { paths: ['architecture/owner-merges.md'] },
      { kind: 'version-pr' },
      { kind: 'npm-stage' },
      { paths: ['.github/workflows/release.yml'] },
      { kind: 'dropped-witness' },
    ]
    for (const [at, asked] of reserved.entries()) {
      const made = bench()
      const cardId = 1520 + at
      admitWith(made, cardId, ['src/a.ts'], 'body-1')
      issueWindowShard(made)
      const wait = ownerStop(made, cardId, 'may the card go on?', asked)
      expect(windowCloses(made, wait, '1'), JSON.stringify(asked)).toBe('refused')
      expect(inboxOf(made)).toHaveLength(1)
      expect(shardDecisions(boardReadsOfTheBus(made.db))).toEqual([])
    }
  })

  it('a session that ended without a PR gets its PR from the bus', async () => {
    const run = async (cardId: number, committed: boolean, opens: boolean): Promise<{ made: MergeBench, node: LaunchNodeOnFakeStore, published: number[] }> => {
      const made = bench()
      admitWith(made, cardId, ['src/a.ts'], 'body-1')
      made.tick()
      const published: number[] = []
      const node = endedSession(made, cardId, committed, () => {
        published.push(cardId)
        if (opens)
          appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:shift:1', cardId, pr: 990, head: null, dedupeKey: `${PR_OPENED}:${cardId}:990`, payload: { pr: 990 }, legacy: false })
      })
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
      made.tick()
      return { made, node, published }
    }

    const opened = await run(1530, true, true)
    expect(opened.node.stopOverdue()).toEqual([])
    expect(opened.published).toEqual([1530])
    expect(eventsOf(opened.made.db, CARD_SESSION_ENDED)).toEqual([expect.objectContaining({ published: true, stopped: false })])

    const refused = await run(1531, true, false)
    expect(refused.node.stopOverdue()).toEqual([1531])
    expect(eventsOf(refused.made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringContaining('the bus ran tree-pr over the commit in /trees/mc-1531 and it opened no pull request') })])

    const empty = await run(1532, false, true)
    expect(empty.node.stopOverdue()).toEqual([1532])
    expect(empty.published).toEqual([])
  })
})
