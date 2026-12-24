import type { Answered } from '../../nodes/answer/answerer.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SCOPE_WIDENED, SHARD_ISSUED } from '../../core/events.js'
import { MachineSessions } from '../../core/machine-sessions.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { ANSWER_RESTARTS, AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { claudeAnswerer, FreshBaseConflict, ownerQuestionPath, windowGateRule } from '../../nodes/answer/answerer.js'
import { MAX_RESTARTS } from '../../nodes/launch/continuation.js'
import { heldSessionStop } from '../../nodes/launch/launch-candidates.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { CONCEPT_WIDENING_REASON, isNewFile } from '../../nodes/launch/tree-pr-widening.js'
import { asksForThePath } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from '../bus/bus-fake.js'
import { ranTheGreenGate } from '../bus/gate-stream.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { questionBlock } from './question-report.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3061
const TOUCHED = 'scripts/a.ts'
const FREE = 'scripts/core/layer-map.ts'
const SECOND_FREE = 'scripts/core/lanes.ts'
const NEW_FREE = 'scripts/core/new-helper.ts'
const RESERVED = 'eslint.config.mjs'
const FREE_QUESTION = `the touches do not cover ${FREE}; widen them`
const RESERVED_QUESTION = `the touches do not cover ${FREE} and ${RESERVED}; widen them`
const RESERVED_AND_NEW = 'scripts/release/new-step.ts'
const RESERVED_FOR_THE_WINDOW = '.claude/rules/tests.md'
const KEPT_BY_OWNER_MERGES = 'scripts/ports/isolation.ts'
const NEW_RESERVED_QUESTION = `the touches do not cover ${FREE} and ${RESERVED_AND_NEW}; widen them`
const CITED_IN_A_WINDOW_QUESTION = `should the retry in ${FREE} back off for 30 or 60 seconds?`
const CITED_IN_A_QUESTION = `does ${FREE} count a dropped card as merged, and which should the card report?`
const CITED_WITH_THE_WORD_SCOPE = `does ${FREE} count a dropped card in scope of the release, or only a merged one?`
const OWNERS_KIND_QUESTION = `the touches do not cover ${FREE}, and the fix has to drop the witness of the old map; widen them`
const OLD_BODY = 'aaaa1111'
const NEW_BODY = 'bbbb2222'
const OTHER_MATTER = 'which of the two readers holds the admission?'
const SHORT_NAME = 'answer-executor.ts'
const TIMED_OUT_QUESTION = `the touches do not cover ${FREE}, whose test timed out under load; widen them`
const NOT_PUT_AS_A_QUESTION = [
  `${FREE} is outside the touches; tell me whether the retry backs off for 30 or 60 seconds`,
  `the retry needs a decision between 30 and 60 seconds. The touches do not cover ${FREE}.`,
  `the touches do not cover ${FREE}; widen them. Tell me which of the two readers holds the admission.`,
  `may the touches widen to ${FREE}? Also pick the retry interval: 30 or 60 seconds.`,
  `the touches do not cover ${FREE}; the retry in ${TOUCHED} contradicts the card's acceptance`,
  `the touches do not cover ${FREE}; the acceptance in the card scope is wrong and needs the owner`,
  `the touches do not cover ${FREE}; the witness W1 has to move to scripts/b.test.ts`,
]
const ASKED_WITH_ITS_REASON = [
  `the touches do not cover ${FREE}. The fix cannot be done without it.`,
  `may the touches widen to ${FREE}? The test imports it.`,
  `may I edit ${FREE}, which is outside the touches?`,
]
const HANDOFF = [`current card: #${CARD}`, `queue: #${CARD}`, 'done: x', 'not done: x', 'delegation: none', 'next task: x', 'local decisions: none', 'owner waits: none', 'decisions: none', 'intake tokens: none', 'stop reason: a question', 'continue when: now'].join('\n')
const asksToWiden = (text: string, ...paths: string[]): string => questionBlock(text, { kind: 'outside-touches', paths })
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  vi.restoreAllMocks()
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'free-path-question-'))
  roots.push(root)
  return root
}

function treeWithTheNamedFiles(): string {
  const worktree = scratch()
  mkdirSync(path.join(worktree, path.dirname(FREE)), { recursive: true })
  writeFileSync(path.join(worktree, FREE), 'export const map = {}\n')
  writeFileSync(path.join(worktree, RESERVED), 'export default []\n')
  mkdirSync(path.join(worktree, path.dirname(KEPT_BY_OWNER_MERGES)), { recursive: true })
  writeFileSync(path.join(worktree, KEPT_BY_OWNER_MERGES), 'export {}\n')
  return worktree
}

function record(made: MergeBench, type: string, payload: Record<string, unknown>, key: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false })
  made.tick()
}

type Contour = 'cheap' | 'ladder'

function admit(made: MergeBench, key: string, contour: Contour = 'cheap', body: { bodySha?: string } = {}): void {
  const text = `card: #${CARD} a-card [implement/construct/M/${contour}/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  record(made, CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour, depends: [], admission: key, text, textSha: textSha(text), ...body }, key)
}

class CountingStarter implements CardStarter, SessionContinuer {
  started = 0
  continued = 0

  constructor(private readonly worktree: string) {}

  start(card: QueuedCard): CardStart {
    this.started += 1
    return { kind: 'started', card: { session: `s-${this.started}`, worktree: this.worktree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}

  continueFrom(_card: QueuedCard, from: StartedCard): CardStart {
    this.continued += 1
    return { kind: 'started', card: { ...from, session: `s-c${this.continued}` } }
  }
}

interface Launching {
  made: MergeBench
  starter: CountingStarter
  node: LaunchNodeOnFakeStore
  ends: (report: string) => void
  round: () => Promise<void>
}

function launching(): Launching {
  const made = mergeBench()
  benches.push(made)
  const starter = new CountingStarter(treeWithTheNamedFiles())
  let report: string | null = null
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter, ladder: starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => false, handedOff: () => report !== null, reportOf: () => report, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const round = async (): Promise<void> => {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
    made.tick()
  }
  const ends = (lines: string): void => {
    report = `${HANDOFF}\n${lines}\n`
    node.stopOverdue()
    made.tick()
  }
  return { made, starter, node, ends, round }
}

async function launchEndingOn(lines: string, contour: Contour = 'cheap'): Promise<Launching> {
  const run = launching()
  admit(run.made, 'admission-1', contour)
  await run.round()
  run.ends(lines)
  return run
}

interface Answering {
  made: MergeBench
  sessions: { widened: string | null, fresh: boolean | undefined }[]
  outsideOfTheFirst: string[]
}

interface AnswerSetting {
  firstStop?: Record<string, unknown>
  shard?: boolean
  duringTheSession?: (made: MergeBench) => void
  folder?: string
}

function asks(owner: string | null, after = sha('a')): Answered {
  return { session: 'answer-1', resumed: false, atContextWarn: false, before: sha('a'), after, owner }
}

async function answerEndingOn(changed: readonly string[], replies: readonly Answered[], setting: AnswerSetting = {}): Promise<Answering> {
  const made = mergeBench()
  benches.push(made)
  const trees = scratch()
  if (setting.folder !== undefined)
    mkdirSync(path.join(trees, `mc-${CARD}`, setting.folder), { recursive: true })
  if (setting.shard === true)
    record(made, SHARD_ISSUED, { id: `shard-${CARD}`, under: null }, 'shard')
  admit(made, 'admission-1', 'cheap', { bodySha: OLD_BODY })
  record(made, CARD_STARTED, { session: 'card-session-1', worktree: path.join(trees, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, 'start')
  record(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'a question', ...setting.firstStop }, 'first')
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop, cardBody: OLD_BODY })
  made.tick()
  const sessions: Answering['sessions'] = []
  const outsideOfTheFirst: string[] = []
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer: async (request) => {
    if (sessions.length === 0)
      outsideOfTheFirst.push(...request.outsideTouches?.([TOUCHED, FREE]) ?? [])
    sessions.push({ widened: request.widened, fresh: request.fresh })
    setting.duringTheSession?.(made)
    return replies[Math.min(sessions.length, replies.length) - 1]!
  }, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [...changed] })
  await executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  made.tick()
  return { made, sessions, outsideOfTheFirst }
}

interface AnswererRound { asks?: string, files?: Record<string, string>, conflict?: boolean }

async function answererRound({ asks: question, files = {}, conflict = false }: AnswererRound): Promise<Answered> {
  const root = scratch()
  const worktree = path.join(root, `mc-${CARD}`)
  const answers = path.join(root, 'answers')
  for (const [file, text] of Object.entries({ 'construct.json': JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: ['pnpm run gate'] } }), ...files })) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), text)
  }
  return claudeAnswerer(answers, {
    client: claudeClient,
    cardText: () => 'the card body',
    available: () => true,
    remoteHead: () => sha('a'),
    spawn: async (run) => {
      ranTheGreenGate(run)
      if (question !== undefined)
        writeFileSync(ownerQuestionPath(answers, 'card-session-1', 1), question)
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
    newSession: () => 'new-session-1',
    pending: () => Object.keys(files),
    publish: () => {
      if (conflict)
        throw new FreshBaseConflict({ files: [FREE], failure: null })
    },
    context: () => 1000,
    contextWarn: () => 200_000,
    spent: () => 0,
    spendWarn: () => 2_400_000,
    overspent: () => false,
    startOverhead: () => 0,
    greenGate: () => null,
    diff: () => '',
  })({ lease: { taskKey: `answer:${CARD}`, queue: 'answer', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:worker-1' }, source: { kind: 'question', detail: 'a question', widen: null, events: [], decisions: [] }, widened: null, card: { session: 'card-session-1', worktree, branch: `feat/card-${CARD}` } })
}

const stopsOf = (made: MergeBench): Record<string, unknown>[] => eventsOf(made.db, CARD_STOPPED)
const stopsAfterTheFirst = (made: MergeBench): Record<string, unknown>[] => stopsOf(made).slice(1)

function stoppedBefore(paths: readonly string[], reason: string = QUESTION_AGENT): Launching {
  const run = launching()
  admit(run.made, 'admission-1')
  record(run.made, CARD_STARTED, { session: 'old', worktree: scratch(), branch: `feat/card-${CARD}`, base: sha('1') }, 'old')
  record(run.made, CARD_STOPPED, { reason, code: OUTSIDE_TOUCHES, paths, widen: paths, detail: 'an old stop' }, 'old')
  return run
}

describe('a question about a free path is widened (law 1 of 0.52)', () => {
  it('a session that ends on a question about free paths is continued with the paths widened, at launch and at answer', async () => {
    const launched = await launchEndingOn(asksToWiden(FREE_QUESTION, FREE))

    expect(launched.starter.continued).toBe(1)
    expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths: [FREE], admission: expect.any(Number) })])
    expect(eventsOf(launched.made.db, CARD_CONTINUED)).toHaveLength(1)
    expect(stopsOf(launched.made)).toEqual([])
    expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toEqual([])

    const answered = await answerEndingOn([TOUCHED, FREE], [asks(FREE_QUESTION), asks(null, sha('b'))])

    expect(answered.sessions).toEqual([{ widened: null, fresh: false }, { widened: expect.stringContaining(FREE), fresh: false }])
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths: [FREE], admission: expect.any(Number) })])
    expect(eventsOf(answered.made.db, CARD_ANSWERED)).toHaveLength(1)
    expect(stopsAfterTheFirst(answered.made)).toEqual([])
    expect(eventsOf(answered.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('a question that names a reserved path or another matter still opens its wait', async () => {
    const reserved = await launchEndingOn(asksToWiden(RESERVED_QUESTION, FREE, RESERVED))
    expect(reserved.starter.continued).toBe(0)
    expect(stopsOf(reserved.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, code: OUTSIDE_TOUCHES, paths: [RESERVED], widen: [RESERVED] })])
    expect(eventsOf(reserved.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)

    for (const lines of [null, 'D-441'].map(decision => `${asksToWiden(FREE_QUESTION, FREE)}\n${questionBlock(OTHER_MATTER, { decision })}`)) {
      const mixed = await launchEndingOn(lines)
      expect(mixed.starter.continued).toBe(0)
      expect(stopsOf(mixed.made)).toEqual([expect.objectContaining({ code: OPEN_QUESTION, blocker: expect.stringContaining(OTHER_MATTER) })])
      expect(eventsOf(mixed.made.db, OWNER_WAIT_OPENED).map(wait => wait.text)).toEqual([expect.stringContaining(OTHER_MATTER)])
      expect(eventsOf(mixed.made.db, SCOPE_WIDENED)).toEqual([])
    }

    const atAnswer = await answerEndingOn([TOUCHED, FREE, RESERVED], [asks(RESERVED_QUESTION)])
    expect(atAnswer.sessions).toHaveLength(1)
    expect(stopsAfterTheFirst(atAnswer.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER })])
    expect(eventsOf(atAnswer.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)

    const atTheContextWarn = await answerEndingOn([TOUCHED, FREE, RESERVED], [{ ...asks(RESERVED_QUESTION), atContextWarn: true }])
    expect(atTheContextWarn.sessions).toHaveLength(1)
    expect(stopsAfterTheFirst(atTheContextWarn.made)).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES, paths: [RESERVED], widen: [RESERVED] })])

    const otherAtAnswer = await answerEndingOn([TOUCHED, FREE], [asks(OTHER_MATTER)])
    expect(otherAtAnswer.sessions).toHaveLength(1)
    expect(stopsAfterTheFirst(otherAtAnswer.made)).toHaveLength(1)
    expect(eventsOf(otherAtAnswer.made.db, SCOPE_WIDENED)).toEqual([])
  })

  it('a reserved path that does not exist yet stops the question that names it, at both nodes', async () => {
    const launched = await launchEndingOn(asksToWiden(NEW_RESERVED_QUESTION, FREE, RESERVED_AND_NEW))
    expect(launched.starter.continued).toBe(0)
    expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([])
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, code: OUTSIDE_TOUCHES, paths: [RESERVED_AND_NEW], widen: [RESERVED_AND_NEW] })])
    expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)

    const answered = await answerEndingOn([TOUCHED, FREE], [asks(NEW_RESERVED_QUESTION)])
    expect(answered.sessions).toHaveLength(1)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
    expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, detail: expect.stringContaining(RESERVED_AND_NEW) })])
    expect(eventsOf(answered.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)

    const atTheContextWarn = await answerEndingOn([TOUCHED, FREE], [{ ...asks(NEW_RESERVED_QUESTION), atContextWarn: true }])
    expect(stopsAfterTheFirst(atTheContextWarn.made)).toEqual([expect.objectContaining({ code: OUTSIDE_TOUCHES, paths: [RESERVED_AND_NEW], widen: [RESERVED_AND_NEW] })])
  })

  it('a question on another matter that only cites a free path is kept, at both nodes', async () => {
    for (const line of [questionBlock(CITED_IN_A_WINDOW_QUESTION, { decision: 'D-441', paths: [FREE] }), questionBlock(CITED_IN_A_QUESTION, { paths: [FREE] }), questionBlock(CITED_WITH_THE_WORD_SCOPE)]) {
      const launched = await launchEndingOn(line)
      expect(launched.starter.continued).toBe(0)
      expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([])
      expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ code: OPEN_QUESTION, blocker: expect.stringContaining(FREE) })])
      expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)
    }
    for (const question of [CITED_IN_A_WINDOW_QUESTION, CITED_IN_A_QUESTION, CITED_WITH_THE_WORD_SCOPE]) {
      for (const atContextWarn of [false, true]) {
        const answered = await answerEndingOn([TOUCHED, FREE], [{ ...asks(question), atContextWarn }])
        expect(answered.sessions).toHaveLength(1)
        expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
        expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, detail: question })])
        expect(stopsAfterTheFirst(answered.made)[0]).not.toHaveProperty('widen')
      }
    }
  })

  it('a question of an owner kind that names a free path still opens its wait, at both nodes', async () => {
    const launched = await launchEndingOn(questionBlock(OWNERS_KIND_QUESTION, { kind: 'dropped-witness', paths: [FREE] }))
    expect(launched.starter.continued).toBe(0)
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER })])
    expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)

    const answered = await answerEndingOn([TOUCHED, FREE], [asks(OWNERS_KIND_QUESTION)])
    expect(answered.sessions).toHaveLength(1)
    expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER })])
    expect(eventsOf(answered.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)
  })

  it('a path only owner-merges.md keeps is not widened, at launch and by an old stop', async () => {
    const launched = await launchEndingOn(asksToWiden(`the touches do not cover ${KEPT_BY_OWNER_MERGES}; widen them`, KEPT_BY_OWNER_MERGES))
    expect(launched.starter.continued).toBe(0)
    expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([])
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ code: OUTSIDE_TOUCHES, widen: [KEPT_BY_OWNER_MERGES] })])

    const old = stoppedBefore([FREE, KEPT_BY_OWNER_MERGES])
    expect(heldSessionStop(LAUNCH_BUS.launches(old.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [KEPT_BY_OWNER_MERGES] })
  })

  it('an owner-merges.md that cannot be read frees no path', () => {
    const old = stoppedBefore([FREE])
    expect(heldSessionStop(LAUNCH_BUS.launches(old.made.db), CARD)).toBeNull()
    vi.spyOn(process, 'cwd').mockReturnValue(scratch())
    expect(heldSessionStop(LAUNCH_BUS.launches(old.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [FREE] })
  })

  it('under a shard the owner stop records only the reserved path as the widen, changed in the tree or not', async () => {
    for (const changed of [[TOUCHED, FREE, RESERVED_FOR_THE_WINDOW], [TOUCHED, FREE]]) {
      const answered = await answerEndingOn(changed, [asks(`the touches do not cover ${FREE} and ${RESERVED_FOR_THE_WINDOW}; widen them`)], { shard: true })
      expect(answered.sessions).toHaveLength(1)
      expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, widen: [RESERVED_FOR_THE_WINDOW] })])
    }
  })

  it('a free path of a widen stop is widened by the node, and the session still reports it as outside the touches', async () => {
    const answered = await answerEndingOn([TOUCHED, FREE], [asks(null, sha('b'))], { firstStop: { widen: [FREE] } })
    expect(answered.sessions).toEqual([{ widened: expect.stringContaining(FREE), fresh: false }])
    expect(answered.outsideOfTheFirst).toEqual([FREE])
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths: [FREE] })])
  })

  it.each([
    ['the bus itself raised', { askedByTheBus: true }],
    ['the gate raised with no violation on a free path', { noViolationFreePath: true }],
  ] as const)('a question %s is not widened away', async (_which, mark) => {
    const answered = await answerEndingOn([TOUCHED, FREE], [{ ...asks(FREE_QUESTION), ...mark }])
    expect(answered.sessions).toHaveLength(1)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
    expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ detail: expect.stringContaining(FREE_QUESTION) })])
  })

  it('the answerer marks the questions the bus raised, and not the one the session wrote', async () => {
    const unresolved = await answererRound({ files: { [FREE]: 'import { gone } from \'./gone.js\'\nexport { gone }\n' } })
    expect(unresolved).toMatchObject({ owner: expect.stringContaining('scripts/core/gone.js'), askedByTheBus: true })

    const unmerged = await answererRound({ conflict: true })
    expect(unmerged).toMatchObject({ owner: expect.stringContaining(FREE), askedByTheBus: true })

    const written = await answererRound({ asks: FREE_QUESTION })
    expect(written.owner).toBe(FREE_QUESTION)
    expect(written.askedByTheBus).toBeUndefined()
  })

  it('a question asked on a body amended during the session is not widened', async () => {
    const answered = await answerEndingOn([TOUCHED, FREE], [asks(FREE_QUESTION)], { duringTheSession: made => admit(made, 'admission-2', 'cheap', { bodySha: NEW_BODY }) })
    expect(answered.sessions).toHaveLength(1)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
  })

  it('a ladder session is not continued, and its stop records the free paths and the question', async () => {
    const launched = await launchEndingOn(asksToWiden(FREE_QUESTION, FREE), 'ladder')
    expect(launched.starter.continued).toBe(0)
    expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([])
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ code: OUTSIDE_TOUCHES, paths: [FREE], widen: [FREE], blocker: FREE_QUESTION })])
  })

  it.each<[string, boolean]>([
    [FREE_QUESTION, true],
    [`may the touches widen to ${FREE}?`, true],
    [`may the touches widen to ${FREE} and ${TOUCHED}, so the answer records scope.widened?`, true],
    [`the answer records scope.widened the way ${FREE} does; may the touches widen to it?`, true],
    [`the test needs ${FREE}, outside the touches`, true],
    [`the fix is in ${FREE}, outside the touches of #${CARD}. May I edit it?`, true],
    [`can we add ${FREE} to the touches?`, true],
    [CITED_IN_A_WINDOW_QUESTION, false],
    [CITED_IN_A_QUESTION, false],
    [CITED_WITH_THE_WORD_SCOPE, false],
    [`${FREE} is outside the touches; should its retry back off for 60 seconds?`, false],
    [`should the retry in ${FREE}, which is outside the touches, back off for 60 seconds?`, false],
    [`should the retry in ${FREE} back off, and may the touches widen to it?`, false],
    [`may the touches widen to ${FREE} or should the retry stay?`, false],
    [`may I change the retry policy the way ${FREE} does?`, false],
    [`may I change ${FREE} to drop the second read?`, false],
    ...NOT_PUT_AS_A_QUESTION.map((question): [string, boolean] => [question, false]),
    [`may the touches widen to ${FREE}, because I do not know who reads it?`, false],
    [`may the touches widen to ${FREE}? The retry backs off for 60 seconds.`, false],
    [`the touches do not cover ${FREE}; the retry in ${FREE} should back off for 60 seconds`, false],
    [`does ${FREE} count a dropped card, outside the touches`, false],
    [`${FREE} is outside the touches, does it count a dropped card`, false],
    [`the touches do not cover ${FREE}; widen them and merge #12 first`, false],
    [`the test needs ${FREE}; widen them and merge #12 first`, false],
    [`the test needs ${FREE}; add it to the touches and merge #12 first`, false],
    [`the test needs ${FREE}`, false],
    ...ASKED_WITH_ITS_REASON.map((question): [string, boolean] => [question, true]),
    [`may I add ${FREE}?`, true],
    [`the touches do not cover ${FREE} and ${SECOND_FREE}; may they be added?`, true],
    [`the touches do not cover ${FREE} and ${SECOND_FREE}; may they be edited?`, true],
    [`the touches do not cover ${FREE}, and the fix needs it`, true],
    [`${FREE} is outside the touches. The witness W1 fails without it.`, true],
    [`may the touches widen to ${FREE}, because the test imports it?`, true],
    [`may I edit ${FREE}, which the test imports?`, true],
    [`the touches do not cover ${FREE}, which is needed for the fix`, true],
    [`the touches do not cover ${FREE}. It is imported by the test.`, true],
    [`the touches do not cover ${FREE}, which the owner wants rewritten`, false],
    [`the touches do not cover ${FREE}; the fix does not need it`, false],
    [`the touches do not cover ${FREE}; the card is wrong and needs it`, false],
    [`the touches do not cover ${FREE}, whose retry is wrong`, false],
    [`the touches do not cover ${FREE}: the acceptance is wrong`, false],
    [`the test imports ${FREE}. The fix cannot be done without it.`, false],
    [`may the touches widen to ${FREE} or ${TOUCHED}?`, true],
    [`may we widen the card to ${FREE}?`, true],
    [`may we widen #${CARD} to ${FREE}?`, true],
    [`may the card be widened to ${FREE}?`, true],
    [`may card #${CARD} widen to ${FREE}?`, true],
    [`may the touches of this card be extended by ${FREE}?`, true],
    [`may the scope of the card be widened to ${FREE}?`, true],
    [`the touches do not cover ${FREE}; may the card be widened to it?`, true],
    [`the touches do not cover ${FREE}; may they be widened?`, true],
    [`the touches do not cover ${FREE}; may it be added?`, true],
    [`could the touches include ${FREE}?`, true],
    [`may ${FREE} be edited too?`, true],
    [`may ${FREE} be added to the touches?`, true],
    [`may ${FREE} be included in the touches?`, true],
    [`could ${FREE} be covered by the touches?`, true],
    [`the touches do not cover ${FREE}`, true],
    [`the touches do not cover ${FREE}, which reads contract/factory.json`, true],
    [`the touches as admitted\n  do not cover ${FREE}`, true],
    [`the touches miss ${FREE}`, true],
    [`the test needs ${FREE}; widen the touches`, true],
    [`the test needs ${FREE}; please add it to the touches`, true],
    ['the touches do not cover scripts/owner/say.ts or scripts/core/tell/which.ts', true],
  ])('%s asks for the path: %s', (question, asked) => {
    expect(asksForThePath(question)).toBe(asked)
  })

  it('a question put to the window about free paths alone is widened too', async () => {
    const run = await launchEndingOn(questionBlock(FREE_QUESTION, { kind: 'outside-touches', paths: [FREE], decision: 'D-441' }))
    expect(run.starter.continued).toBe(1)
    expect(eventsOf(run.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths: [FREE] })])
    expect(eventsOf(run.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('a question on another matter not put as a question is kept, at both nodes', async () => {
    for (const question of NOT_PUT_AS_A_QUESTION) {
      for (const line of [null, 'D-441'].map(decision => questionBlock(question, { paths: [FREE], decision }))) {
        const launched = await launchEndingOn(line)
        expect(launched.starter.continued).toBe(0)
        expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([])
        expect(stopsOf(launched.made)).toHaveLength(1)
        expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)
      }
      const answered = await answerEndingOn([TOUCHED, FREE], [asks(question)])
      expect(answered.sessions).toHaveLength(1)
      expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
      expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ detail: question })])
    }
  })

  it('a free path that does not exist yet is widened, alone and beside an existing one, at both nodes', async () => {
    for (const paths of [[NEW_FREE], [FREE, NEW_FREE]]) {
      const question = `the touches do not cover ${paths.join(' and ')}; widen them`
      const launched = await launchEndingOn(asksToWiden(question, ...paths))
      expect(launched.starter.continued).toBe(1)
      expect(eventsOf(launched.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths, admission: expect.any(Number) })])
      expect(stopsOf(launched.made)).toEqual([])
      expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toEqual([])

      const answered = await answerEndingOn([TOUCHED, FREE], [asks(question), asks(null, sha('b'))], { folder: 'scripts' })
      expect(answered.sessions).toHaveLength(2)
      expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths })])
      expect(stopsAfterTheFirst(answered.made)).toEqual([])
    }
  })

  it('a new file is a missing file under a folder the tree has', () => {
    const tree = treeWithTheNamedFiles()
    expect([NEW_FREE, 'scripts/new/deep/helper.ts'].filter(file => isNewFile(tree, file))).toHaveLength(2)
    expect([FREE, SHORT_NAME, 'scope.widened', '@types/express.js', 'scripts/core', 'scripts/../../out.ts', 'scripts/**/new.ts', '/health.ts'].filter(file => isNewFile(tree, file))).toEqual([])
  })

  it('an ordinary request to widen the card or its touches is widened, at both nodes', async () => {
    const requests = ['may the card be widened to it?', 'may they be widened?'].map(request => `the touches do not cover ${FREE}; ${request}`)
    for (const question of [...requests, ...ASKED_WITH_ITS_REASON]) {
      const launched = await launchEndingOn(asksToWiden(question, FREE))
      expect(launched.starter.continued).toBe(1)
      expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toEqual([])

      const answered = await answerEndingOn([TOUCHED, FREE], [asks(question), asks(null, sha('b'))])
      expect(answered.sessions).toHaveLength(2)
      expect(stopsAfterTheFirst(answered.made)).toEqual([])
    }
  })

  it('an answer session that pushed a new head is not continued for its question', async () => {
    const answered = await answerEndingOn([TOUCHED, FREE], [asks(FREE_QUESTION, sha('b'))])
    expect(answered.sessions).toHaveLength(1)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED)).toEqual([])
  })

  it('an answer question that says a timeout under load with no verdict of the gate is widened as any other on a free path', async () => {
    expect(asksForThePath(TIMED_OUT_QUESTION)).toBe(true)
    const answered = await answerEndingOn([TOUCHED, FREE], [asks(TIMED_OUT_QUESTION), asks(null, sha('b'))])
    expect(answered.sessions).toHaveLength(2)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED).map(event => event.paths)).toEqual([[FREE]])
  })

  it('the answer session is told who widened the paths of a widen stop: the bus or the amend', async () => {
    const free = await answerEndingOn([TOUCHED, FREE], [asks(null, sha('b'))], { firstStop: { widen: [FREE] } })
    expect(free.sessions.map(session => session.widened)).toEqual([`${FREE}, ${CONCEPT_WIDENING_REASON}`])

    const amended = await answerEndingOn([TOUCHED], [asks(null, sha('b'))], { firstStop: { widen: [TOUCHED] } })
    expect(amended.sessions.map(session => session.widened)).toEqual([`${TOUCHED}, by the window's amend of the card`])
  })

  it('a widen by the question keeps the record of the amend before it', async () => {
    const answered = await answerEndingOn([TOUCHED, FREE], [asks(FREE_QUESTION), asks(null, sha('b'))], { firstStop: { widen: [TOUCHED] } })
    expect(answered.sessions).toHaveLength(2)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED).map(event => event.paths)).toEqual(expect.arrayContaining([[TOUCHED], [FREE]]))
  })

  it('each round of an answer that asks about another free path records its own widen', async () => {
    const answered = await answerEndingOn([TOUCHED, FREE, SECOND_FREE], [asks(FREE_QUESTION), asks(`the touches do not cover ${SECOND_FREE}; widen them`), asks(null, sha('b'))])
    expect(answered.sessions).toHaveLength(3)
    expect(eventsOf(answered.made.db, SCOPE_WIDENED).map(event => event.paths)).toEqual([[FREE], [SECOND_FREE]])
  })

  it('a launch stop records a named word that is no repository path as dropped', async () => {
    const launched = await launchEndingOn(asksToWiden(`the touches do not cover ${RESERVED} and ${SHORT_NAME}; widen them`, RESERVED, SHORT_NAME))
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ widen: [RESERVED], dropped: [SHORT_NAME] })])
  })

  it('a window question about a free path opens no wait beside a question on another matter', async () => {
    const launched = await launchEndingOn(`${questionBlock(FREE_QUESTION, { kind: 'outside-touches', paths: [FREE], decision: 'D-441' })}\n${questionBlock(OTHER_MATTER)}`)
    expect(eventsOf(launched.made.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ text: expect.stringContaining(OTHER_MATTER) })])
    expect(stopsOf(launched.made)).toHaveLength(1)
    expect(stopsOf(launched.made)[0]).not.toHaveProperty('window')
  })

  it('an old stop on free paths no longer holds the launch', async () => {
    const free = stoppedBefore([FREE])
    expect(heldSessionStop(LAUNCH_BUS.launches(free.made.db), CARD)).toBeNull()
    admit(free.made, 'admission-2')
    await free.round()
    expect(free.starter.started).toBe(1)

    const reserved = stoppedBefore([FREE, RESERVED])
    expect(heldSessionStop(LAUNCH_BUS.launches(reserved.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [RESERVED] })
    admit(reserved.made, 'admission-2')
    await reserved.round()
    expect(reserved.starter.started).toBe(0)
  })

  it('an old stop that also carries an owner matter holds the launch while its wait is open', () => {
    const run = stoppedBefore([FREE], QUESTION_OWNER)
    expect(heldSessionStop(LAUNCH_BUS.launches(run.made.db), CARD)).toBeNull()

    record(run.made, OWNER_WAIT_OPENED, { need: 'decision', card: CARD, text: OTHER_MATTER }, 'owner-matter')
    expect(heldSessionStop(LAUNCH_BUS.launches(run.made.db), CARD)).toMatchObject({ code: OUTSIDE_TOUCHES, paths: [FREE] })
  })

  it('a session that keeps asking about widened paths ends in a fault at the bound, at launch and at answer', async () => {
    const launched = await launchEndingOn(asksToWiden(FREE_QUESTION, FREE))
    for (let ended = 1; ended <= MAX_RESTARTS; ended += 1)
      launched.ends(asksToWiden(FREE_QUESTION, FREE))
    expect(launched.starter.continued).toBe(MAX_RESTARTS)
    expect(stopsOf(launched.made)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringMatching(/^continuation-limit: /) })])

    const answered = await answerEndingOn([TOUCHED, FREE], [asks(FREE_QUESTION)])
    expect(answered.sessions).toHaveLength(ANSWER_RESTARTS + 1)
    expect(stopsAfterTheFirst(answered.made)).toEqual([expect.objectContaining({ reason: 'fault', code: 'continuation-limit' })])
  })

  it('the answer prompt tells the session to edit a free path and name it, not to ask', () => {
    const rule = windowGateRule({ session: 's', worktree: '/tree', branch: 'feat/card' }, { witnesses: [], prepush: [] } as never, '/tree/question')
    expect(rule).toContain('edit it and name it in the report with the reason; do not ask about it')
  })
})
