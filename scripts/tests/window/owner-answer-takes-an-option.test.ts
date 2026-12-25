import type { OptionAction, Question } from '../../core/question.js'
import type { GrownDerived } from '../../policy/derived-files.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { downgradeAction, ownerAllowed, runAdmit } from '../../../src/commands/intake/admit.js'
import { downgradeQuestion } from '../../../src/commands/intake/downgrade-answer.js'
import { BUS_DB_VARIABLE } from '../../core/bus-path.js'
import { amendOwedQuestion, emptyRoundQuestion, growthQuestion } from '../../core/bus-questions.js'
import { registerCardFunctions } from '../../core/card-functions.js'
import { downgradeWaitId } from '../../core/downgrade-wait.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_WAITING, OWNER_WAIT_CLOSED, WINDOW_REQUEST, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE, CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import { ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import * as intake from '../../intake/bus-intake.js'
import { answerQuestion } from '../../nodes/answer/answer-questions.js'
import { sessionQuestions } from '../../nodes/launch/session-questions.js'
import { shiftWaitAsk } from '../../nodes/launch/tree-pr-process.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { BusDecisions, waitsTheDecisionNames } from '../../policy/decisions/index.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { allowedEntry, derivedGrowthLine, unallowedGrowth } from '../../policy/derived-files.js'
import { mergeDecidedPastRoundLimit } from '../../policy/round-limit-decision.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { cardAllowancesIn } from '../../policy/touch-scope.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, composeBusOnFakeStore, decisionEventReadsOnFakeStore, intakeOnFakeStore, openBusWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { events } = BUS_CONTRACT
const openBusWait = openBusWaitOnFakeStore(Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})

const PR = 1800
const CARD = PR + 100
const HEAD = sha('c')
const WAIT = 'Q1'
const NOW = new Date('2026-12-24T09:00:00.000Z')
const TOUCH = 'src/board/run.ts'
const NESTED = 'src/board/tail.ts'
const ROOT_FILE = 'eslint.config.mjs'
const ONLY_IN_THE_COMMENT = 'src/board/other.ts'
const MISLEADING = ['merge it now', 'review the current head', 'launch it again', 'continue with the fixes', `widen ${ONLY_IN_THE_COMMENT}`, 'option 2, not this one', 'allow-merge PR #1800 · until 2020-01-01T00:00Z · supersedes D-1']

interface Room {
  db: DatabaseSync
  channel: string
  clock: () => Date
  repo: string
  busPath: string
}

const closers: (() => void)[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  closers.splice(0).forEach(close => close())
})

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-option-'))
  closers.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function roomWithAPr(past: 'the round limit' | null = null): Room {
  const bench = mergeBench()
  const root = tempRoot()
  closers.push(() => bench.close())
  writeFileSync(decisionsFileOf(bench.busPath), '')
  bench.gitHub.open({ number: PR, head: HEAD, body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
  bench.tick()
  if (past !== null)
    spendReviewRounds(bench, PR, HEAD)
  return { db: bench.db, channel: path.join(root, 'channel'), clock: bench.clock.now, repo: process.cwd(), busPath: bench.busPath }
}

function roomWithABody(): Room {
  const root = tempRoot()
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  for (const file of [TOUCH, NESTED, ROOT_FILE, ONLY_IN_THE_COMMENT])
    writeFileSync(path.join(repo, file), '')
  const busPath = path.join(root, 'bus.db')
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
  vi.stubEnv('HOME', root)
  writeFileSync(decisionsFileOf(busPath), '')
  const db = composeBus(openBus(busPath))
  closers.push(() => db.close())
  const body = `card: #${CARD} a-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCH}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  expect(runAdmit({ file: path.join(root, `${CARD}.md`), body, dir: repo, dryRun: false, autoConfirm: true, events: busCardEvents(db), admissions: busCardAdmissions(db), cardStates: () => cardStatesOfTheBus(db) }, () => NOW).status).toBe('admitted')
  reduce(db, 'pending', projectionsOnTheFake())
  return { db, channel: path.join(root, 'channel'), clock: () => NOW, repo, busPath }
}

function questionWith(action: OptionAction | undefined, change: Partial<Question> = {}): Question {
  return {
    contract: 1,
    id: 'launch-7:1',
    kind: 'owner-path',
    card: CARD,
    text: 'May the card go on?',
    paths: [NESTED],
    options: [{ label: 'go on', effect: 'the bus makes the move', ...(action === undefined ? {} : { action }) }, { label: 'stop here', effect: 'nothing moves' }],
    recommended: 2,
    why: 'The path is kept for the owner.',
    ...change,
  }
}

function asks(at: Room, question: Question | undefined, { card = CARD, need = 'decision' }: { card?: number | null, need?: 'decision' | 'merge' } = {}): void {
  const opened = openBusWait(at.db, [], at.clock().toISOString(), 'worker:launch:node-1', { need, text: 'the card waits for the owner', ...(need === 'merge' ? { pr: PR } : { command: cardDecisionCommand(CARD) }), ...(card === null ? {} : { card }), lift: { on: ['decision', 'amend'] }, ...(question === undefined ? {} : { question }) })
  expect(opened).toBe(WAIT)
  reduce(at.db, 'pending', projectionsOnTheFake())
  expect(stateOf(at, WAIT)).toBe('open')
}

function stateOf(at: Room, wait: string): string | undefined {
  return cardBusOnTheFake(at.db).ownerWaitOf(wait)?.state
}

function said(at: Room, ...args: string[]): { code: number, lines: string[] } {
  const lines: string[] = []
  const code = runOwnerAnswer([WAIT, ...args], at.db, at.channel, at.clock(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
  return { code, lines }
}

function refuse(): never {
  throw new Error('an owner answer uses no other tool')
}

function busRuns(at: Room): RequestOutcome {
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.db, at.busPath, at.clock, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.db, at.busPath, at.clock, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const [outcome] = new WindowRequests(at.db, at.clock, tools, WINDOW_REQUEST_BUS, at.channel, () => null, at.repo, {} as never).run()
  reduce(at.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function chosen(at: Room, ...args: string[]): RequestOutcome {
  const { code, lines } = said(at, ...args)
  expect(code, lines.join('\n')).toBe(0)
  return busRuns(at)
}

function queuedOn(at: Room): string[] {
  return (at.db.prepare(`SELECT queue FROM tasks WHERE card_id = ? AND state = 'queued' ORDER BY queue`).all(CARD) as { queue: string }[]).map(row => row.queue)
}

function decisionsOf(at: Room): string[] {
  return new BusDecisions(at.db).inForce().map(decision => decision.words)
}

function unusedWords(at: Room): number {
  return existsSync(at.channel) ? readdirSync(at.channel).filter(file => !file.endsWith(USED_WORD)).length : 0
}

function touchesOf(at: Room): string {
  const admitted = events(at.db, { types: [CARD_ADMITTED], card: CARD }).at(-1)
  return /^touches: .*$/m.exec(String(admitted?.data?.text))![0]
}

describe('the owner answers a question by the number of an option', () => {
  it.each([
    ['merge', ['merge']],
    ['review', ['review']],
    ['answer', ['answer']],
    ['launch', ['launch']],
    ['window-takes', []],
    [undefined, []],
  ] as const)('the option with the action %s queues %j and closes the wait', (action, queues) => {
    const at = roomWithAPr()
    asks(at, questionWith(action))
    const before = queuedOn(at)

    const outcome = chosen(at, '1')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(queuedOn(at), outcome.detail).toEqual([...before, ...queues].sort())
    expect(stateOf(at, WAIT)).toBe('closed')
    expect(events(at.db, { types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.answer)).toEqual(['option 1'])
    expect(unusedWords(at)).toBe(0)
  })

  it('the number of an option makes the move of its action whatever the comment says', () => {
    for (const action of ['merge', 'review', 'answer', 'launch', undefined] as const) {
      const silent = roomWithAPr()
      asks(silent, questionWith(action))
      expect(chosen(silent, '1').kind).toBe('done')
      for (const comment of MISLEADING) {
        const at = roomWithAPr()
        asks(at, questionWith(action))
        const outcome = chosen(at, '1', ...comment.split(' '))
        expect(outcome.kind, `${action} ${comment}: ${outcome.detail}`).toBe('done')
        expect(queuedOn(at), `${action} ${comment}`).toEqual(queuedOn(silent))
        expect(stateOf(at, WAIT)).toBe('closed')
      }
    }
  })

  it('the request and the owner channel carry the answer record with the comment as the owner wrote it', () => {
    const at = roomWithAPr()
    asks(at, questionWith(undefined))
    const comment = 'keep it - until 2026-12-31T00:00Z · see #12'
    const record = { contract: 1, question: 'launch-7:1', option: 2, by: 'owner', comment }

    const { code, lines } = said(at, '2', comment)

    expect(code).toBe(0)
    expect(lines).toEqual([expect.stringMatching(new RegExp(`window\\.request \\d+ \\(owner\\.answer ${WAIT}\\) written with the owner's option`))])
    expect(events(at.db, { types: [WINDOW_REQUEST] }).map(event => event.data)).toEqual([{ kind: 'owner.answer', id: WAIT, answer: record, from: ANSWER_SOURCE }])
    const outcome = busRuns(at)
    expect(outcome.kind, outcome.detail).toBe('done')
    expect(decisionsOf(at)).toEqual([expect.stringMatching(/^(?:Q1: )?option 2 — as asked and commented: "stop here: nothing moves — keep it ‑ until 2026‑12‑31T00:00Z • see №12"$/)])
  })

  it('a comment and the words of an option allow no derived growth', () => {
    const [row, listed] = ['src/a.ts (3 → 4)', 'src/board/run.ts']
    const allowed = (at: Room): boolean[] => [row!, listed!].map(entry => allowedEntry(entry, cardAllowancesIn(new BusDecisions(at.db), CARD)))
    const commented = roomWithAPr()
    asks(commented, questionWith(undefined))
    expect(chosen(commented, '1', `never let src/a.ts 4 happen, do not add ${listed}`).kind).toBe('done')
    const worded = roomWithAPr()
    asks(worded, questionWith(undefined, { options: [{ label: 'do not grow', effect: `src/a.ts 4 and ${listed} stay out` }, { label: 'stop here', effect: 'nothing moves' }] }))
    expect(chosen(worded, '1').kind).toBe('done')

    expect([decisionsOf(commented), decisionsOf(worded)]).toEqual([[expect.stringContaining('src/a.ts 4')], [expect.stringContaining('src/a.ts 4')]])
    expect([allowed(commented), allowed(worded)]).toEqual([[false, false], [false, false]])
  })

  it('a decision names only the wait it answers, not a wait the comment names', () => {
    const at = roomWithAPr()
    asks(at, questionWith(undefined))
    expect(chosen(at, '1', 'Q1427 and W77 stay open').kind).toBe('done')

    const named = decisionsOf(at).flatMap(words => waitsTheDecisionNames(at.db, words, { waitIdsAmong: (_db, ids) => [...ids] }))

    expect(named).toEqual([WAIT])
  })

  it('keep-open leaves the wait open and binds nothing', () => {
    const at = roomWithAPr()
    asks(at, questionWith('keep-open'))
    const before = queuedOn(at)

    expect(chosen(at, '1', 'ask me tomorrow')).toMatchObject({ kind: 'done', detail: expect.stringContaining(`${WAIT} stays open`) })

    expect([stateOf(at, WAIT), decisionsOf(at), queuedOn(at)]).toEqual(['open', [], before])
  })

  it('window-takes raises the alarm the window acts on, with a card and with none', () => {
    for (const card of [CARD, null]) {
      const at = roomWithAPr()
      asks(at, questionWith('window-takes', { card }), { card })

      const outcome = chosen(at, '1', 'yours')

      expect(outcome.kind, outcome.detail).toBe('done')
      expect(events(at.db, { types: [BOARD_ALARM] }).map(event => event.data?.detail)).toEqual([expect.stringContaining('the owner leaves it to the window')])
      expect(decisionsOf(at)).toHaveLength(1)
    }
  })

  it('an action that needs a card leaves a wait with no card open and the word unused', () => {
    const at = roomWithAPr()
    asks(at, questionWith('launch', { card: null }), { card: null })

    expect(chosen(at, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining('names no card to launch') })

    expect([stateOf(at, WAIT), unusedWords(at)]).toEqual(['open', 1])
  })

  it('an answer round with no open pull request queues nothing and says why', () => {
    const at = roomWithABody()
    asks(at, questionWith('answer'))

    expect(chosen(at, '1')).toMatchObject({ kind: 'done', detail: expect.stringContaining('the wait names no PR, so no answer round is queued') })

    expect(queuedOn(at)).not.toContain('answer')
    expect(decisionsOf(at)).toHaveLength(1)
  })

  it('a chosen review or launch binds the comment to the card, and nothing when there is none', () => {
    for (const action of ['review', 'launch'] as const) {
      for (const [comment, bound] of [[[], 0], [['look at the tests'], 1]] as const) {
        const at = roomWithAPr()
        asks(at, questionWith(action))
        expect(chosen(at, '1', ...comment).kind).toBe('done')
        expect(decisionsOf(at), `${action} ${comment.join()}`).toHaveLength(bound)
      }
    }
  })

  it('past the review round limit a chosen answer writes continue-fixes and a chosen merge allows the merge', () => {
    const fixes = roomWithAPr('the round limit')
    asks(fixes, questionWith('answer'))
    expect(chosen(fixes, '1', 'merge it').kind).toBe('done')
    expect(decisionsOf(fixes)).toEqual([expect.stringContaining(`continue-fixes PR #${PR} at ${HEAD}: ${WAIT}: option 1`)])
    expect(stateOf(fixes, WAIT)).toBe('closed')

    const merge = roomWithAPr('the round limit')
    asks(merge, questionWith('merge'))
    expect(chosen(merge, '1', 'continue').kind).toBe('done')
    expect(mergeDecidedPastRoundLimit(merge.db, RULE_READS, merge.clock().toISOString(), PR, HEAD)).not.toBeNull()
    expect(queuedOn(merge)).toContain('merge')
  })
})

describe('words are no answer to a question', () => {
  it('an option that does not exist or words in its place are refused and the options are printed', () => {
    const at = roomWithAPr()
    asks(at, questionWith('merge'))
    for (const args of [['0'], ['3'], ['merge'], ['1 go on'], ['go', 'on'], ['-1'], ['1.0']]) {
      const { code, lines } = said(at, ...args)
      expect(code, args.join(' ')).toBe(2)
      const printed = lines.join('\n')
      expect(printed).toContain('May the card go on?')
      expect(printed).toContain('1. go on — the bus makes the move\n')
      expect(printed).toContain('2. stop here — nothing moves (recommended)')
      expect(printed).toContain(`construct-answer ${WAIT} <option> [comment]`)
    }
    expect(events(at.db, { types: [WINDOW_REQUEST] })).toEqual([])
    expect(existsSync(at.channel)).toBe(false)
    expect(stateOf(at, WAIT)).toBe('open')
  })

  it('a request that carries words, a wrong option or no owner word moves nothing', () => {
    const at = roomWithAPr()
    asks(at, questionWith('merge'))
    const before = queuedOn(at)
    const record = { contract: 1, question: 'launch-7:1', option: 1, by: 'owner', comment: null }
    const written = [
      [{ kind: 'owner.answer', id: WAIT, text: 'merge', from: ANSWER_SOURCE }, 'words are not a choice'],
      [{ kind: 'owner.answer', id: WAIT, answer: { ...record, option: 3 }, from: ANSWER_SOURCE }, '3 is not one of the 2 options'],
      [{ kind: 'owner.answer', id: WAIT, answer: { ...record, question: 'another' }, from: ANSWER_SOURCE }, 'another is not the question'],
      [{ kind: 'owner.answer', id: WAIT, answer: { ...record, option: 'merge' }, from: ANSWER_SOURCE }, 'expected a whole number'],
      [{ kind: 'owner.answer', id: WAIT, answer: record }, `--from ${ANSWER_SOURCE}`],
      [{ kind: 'owner.answer', id: WAIT, answer: record, from: ANSWER_SOURCE }, `answer ${WAIT}: ${JSON.stringify(record)}`],
      [{ kind: 'owner.wait.close', id: WAIT, from: ANSWER_SOURCE }, 'words are not a choice'],
    ] as const
    sayToOwnerChannel(at.channel, `answer ${WAIT}: merge`, at.clock())
    sayToOwnerChannel(at.channel, `${WAIT}: merge`, at.clock())
    for (const [request, why] of written) {
      requestFromWindow(WINDOW_REQUEST_BUS, at.db, at.clock().toISOString(), 'forged', request)
      expect(busRuns(at), JSON.stringify(request)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(why) })
    }
    expect([stateOf(at, WAIT), queuedOn(at), unusedWords(at)]).toEqual(['open', before, 2])
  })

  it('a wait with no question still takes words, a number among them', () => {
    for (const words of ['keep it as it is', '1']) {
      const at = roomWithAPr()
      asks(at, undefined)

      expect(chosen(at, words)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${WAIT}: ${words}`) })

      expect(decisionsOf(at)).toEqual([expect.stringContaining(words)])
    }
  })

  it('a question the bus cannot read is refused with its faults, by the command and by the request', () => {
    const at = roomWithAPr()
    asks(at, { ...questionWith('merge'), recommended: 9 })
    const why = `${WAIT} carries a question the bus cannot read: question.recommended: 9 is not one of the 2 options; nothing moves`

    expect(said(at, '1')).toEqual({ code: 2, lines: [`[owner:answer] ${why}`] })

    for (const answer of [undefined, { contract: 1, question: 'launch-7:1', option: 1, by: 'owner', comment: null }]) {
      requestFromWindow(WINDOW_REQUEST_BUS, at.db, at.clock().toISOString(), 'forged', { kind: 'owner.answer', id: WAIT, text: 'merge', from: ANSWER_SOURCE, ...(answer === undefined ? {} : { answer }) })
      expect(busRuns(at)).toMatchObject({ kind: 'refused', detail: why })
    }
    expect(stateOf(at, WAIT)).toBe('open')
  })

  it('a closed wait takes no second option', () => {
    const at = roomWithAPr()
    asks(at, questionWith(undefined))
    expect(chosen(at, '1').kind).toBe('done')

    expect(chosen(at, '1')).toMatchObject({ kind: 'refused', detail: `${WAIT} is no open owner wait; nothing moves` })
  })

  it('a merge wait that asks a question takes an option', () => {
    const at = roomWithAPr()
    asks(at, questionWith('merge'), { need: 'merge' })

    expect(chosen(at, '1').kind).toBe('done')

    expect(queuedOn(at)).toContain('merge')
  })
})

describe('a chosen widen', () => {
  it('the widened paths are the paths of the question and never a path in the comment', () => {
    const at = roomWithABody()
    asks(at, questionWith('widen'))

    const outcome = chosen(at, '1', 'and', 'widen', ONLY_IN_THE_COMMENT, 'too')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(touchesOf(at)).toContain(NESTED)
    expect(touchesOf(at)).not.toContain(ONLY_IN_THE_COMMENT)
    expect(events(at.db, { types: [CARD_ADMITTED], card: CARD }).at(-1)?.data?.text).not.toContain(ONLY_IN_THE_COMMENT)
    expect(stateOf(at, WAIT)).toBe('closed')
    expect(decisionsOf(at)).toEqual([expect.stringContaining(`widen ${ONLY_IN_THE_COMMENT} too`)])
  })

  it('a chosen widen adds every path of the question to the touches, a file of the repository root among them', () => {
    const at = roomWithABody()
    asks(at, questionWith('widen', { paths: [NESTED, ROOT_FILE] }))

    const outcome = chosen(at, '1')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(touchesOf(at)).toContain(NESTED)
    expect(touchesOf(at)).toContain(ROOT_FILE)
    expect(decisionsOf(at)).toEqual([])
  })

  it('a widen the amend does not write leaves the wait open and names the paths', () => {
    const at = roomWithAPr()
    asks(at, questionWith('widen', { paths: [NESTED, ROOT_FILE] }))

    expect(chosen(at, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`${WAIT} stays open: the widen of ${NESTED}, ${ROOT_FILE} is not written`) })

    expect([stateOf(at, WAIT), unusedWords(at)]).toEqual(['open', 1])
  })

  it('a widen by paths the touches hold already closes the wait', () => {
    const at = roomWithABody()
    asks(at, questionWith('widen', { paths: [TOUCH] }))

    const outcome = chosen(at, '1')

    expect([outcome.kind, stateOf(at, WAIT)], outcome.detail).toEqual(['done', 'closed'])
  })
})

describe('a chosen growth', () => {
  const VIOLATION = JSON.stringify({ type: 'dependency', from: 'scripts/core/db.ts', to: 'scripts/ports/git.ts' })
  const GROWN: GrownDerived[] = [{ file: 'contract/ratchet.json', entries: ['gate:bus (3 → 5)', 'boundary:bus->ports (new: 2)'] }, { file: '.dependency-cruiser-known-violations.json', entries: [VIOLATION] }]
  const MORE: GrownDerived[] = [{ file: 'contract/ratchet.json', entries: ['gate:bus (3 → 6)', 'gate:other (3 → 5)'] }]
  const CARD_LINE = `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`
  const ASKED: [string, Question][] = [
    ['update', growthQuestion(CARD, `card #${CARD}, pull request #${PR} at ${HEAD}: ${derivedGrowthLine(GROWN)}`)],
    ['launch', shiftWaitAsk(CARD, `${CARD_LINE} · pull request #${PR}: ${derivedGrowthLine(GROWN)}`).question],
  ]
  const left = (at: Room, grown: GrownDerived[]): GrownDerived[] => unallowedGrowth(grown, cardAllowancesIn(new BusDecisions(at.db), CARD))

  it.each(ASKED)('the option that allows the growth the %s node asks leaves none of it unallowed, and nothing beyond it', (_node, question) => {
    const at = roomWithAPr()
    asks(at, question)
    expect(left(at, GROWN)).toEqual(GROWN)

    const outcome = chosen(at, '1', 'and gate:bus 6 too')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(stateOf(at, WAIT)).toBe('closed')
    expect(left(at, GROWN)).toEqual([])
    expect(left(at, MORE)).toEqual(MORE)
  })

  it('the option that cuts the growth allows none of it and queues an answer round', () => {
    const at = roomWithAPr()
    asks(at, ASKED[0]![1])

    expect(chosen(at, '2').kind).toBe('done')

    expect(left(at, GROWN)).toEqual(GROWN)
    expect(queuedOn(at)).toContain('answer')
  })

  it('a question that names no grown row stays open and leaves the word unused', () => {
    const at = roomWithAPr()
    asks(at, growthQuestion(CARD, 'may it grow?'))

    expect(chosen(at, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining('names no grown row to allow') })

    expect([stateOf(at, WAIT), decisionsOf(at), unusedWords(at)]).toEqual(['open', [], 1])
  })
})

describe('a card with no pull request', () => {
  it.each([
    ['an empty round', emptyRoundQuestion(CARD, null, 'the round left nothing'), '1'],
    ['an amend the window owes', amendOwedQuestion(CARD, null, 'the same question came twice', null), '2'],
  ])('goes back to the launch by the option of %s, with the comment as a decision', (_asked, question, option) => {
    const at = roomWithABody()
    asks(at, question)

    const outcome = chosen(at, option, 'keep the old name')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect([queuedOn(at), stateOf(at, WAIT)]).toEqual([['launch'], 'closed'])
    expect(decisionsOf(at)).toEqual([expect.stringContaining('keep the old name')])
  })
})

describe('a chosen allow-downgrade', () => {
  const WITNESSES = ['the first witness', 'the second witness']

  const allows = (at: Room): boolean[] => WITNESSES.map(witness => ownerAllowed(new BusDecisions(at.db), CARD, [witness], WITNESSES))

  function witnessWait(at: Room, witnesses: readonly string[], weaker: string, asked = true): string[] {
    const actions = witnesses.map(witness => downgradeAction(CARD, witness, WITNESSES))
    const questions = witnesses.map(witness => downgradeQuestion(CARD, { id: `W${WITNESSES.indexOf(witness) + 1}`, old: witness, weaker, unfit: false }))
    appendEvent(at.db, { ts: at.clock().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:${weaker}`, payload: { reason: WITNESS_DOWNGRADE, witnesses, actions, ...(asked ? { questions } : {}), bodySha: weaker }, legacy: false })
    reduce(at.db, 'pending', projectionsOnTheFake())
    const { id } = events(at.db, { types: [CARD_WAITING], card: CARD }).at(-1)!
    const ids = asked ? witnesses.map((_, index) => downgradeWaitId(id, index + 1, witnesses.length)) : [downgradeWaitId(id)]
    expect(ids.map(wait => stateOf(at, wait))).toEqual(ids.map(() => 'open'))
    return ids
  }

  function answered(at: Room, target: string, ...args: string[]): RequestOutcome {
    expect(runOwnerAnswer([target, ...args], at.db, at.channel, at.clock(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
    return busRuns(at)
  }

  it('allows only the witness its own wait asked, not another one the comment names', () => {
    const at = roomWithAPr()
    const [first, second] = witnessWait(at, WITNESSES, 'weaker')

    const outcome = answered(at, second!, '1', 'W1 as well')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect([stateOf(at, first!), stateOf(at, second!)]).toEqual(['open', 'closed'])
    expect(allows(at)).toEqual([false, true])
  })

  it('closes another open wait that asked the same witness and leaves the wait of the other one open', () => {
    const at = roomWithAPr()
    const [old, other] = witnessWait(at, WITNESSES, 'weaker')
    const [again] = witnessWait(at, WITNESSES.slice(0, 1), 'another weaker')

    const outcome = answered(at, again!, '1')

    expect(outcome.detail).toContain(`closed ${old}`)
    expect([old!, other!, again!].map(wait => stateOf(at, wait))).toEqual(['closed', 'open', 'closed'])
  })

  it('the only open downgrade wait of the card takes the option by the card, and refuses words', () => {
    const at = roomWithAPr()
    const [wait] = witnessWait(at, WITNESSES.slice(0, 1), 'weaker')
    const lines: string[] = []
    const say = (words: string): number => runOwnerAnswer([`#${CARD}`, words], at.db, at.channel, at.clock(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))

    expect(say('yes')).toBe(2)
    expect(lines.join('\n')).toContain('words are not a choice')
    expect([events(at.db, { types: [WINDOW_REQUEST] }).length, stateOf(at, wait!)]).toEqual([0, 'open'])

    expect(answered(at, `#${CARD}`, '1').kind).toBe('done')
    expect([allows(at)[0], stateOf(at, wait!)]).toEqual([true, 'closed'])
  })

  it('words sent to the bus past the answer command do not close a downgrade wait that asks by options', () => {
    const at = roomWithAPr()
    const [wait] = witnessWait(at, WITNESSES.slice(0, 1), 'weaker')
    const words = downgradeAction(CARD, WITNESSES[0]!, WITNESSES)
    sayToOwnerChannel(at.channel, `answer #${CARD}: ${words}`, at.clock())
    requestFromWindow(WINDOW_REQUEST_BUS, at.db, at.clock().toISOString(), 'test', { kind: 'owner.answer', card: CARD, text: words, from: ANSWER_SOURCE })

    expect(busRuns(at)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('words are not a choice') })

    expect([allows(at)[0], stateOf(at, wait!), unusedWords(at)]).toEqual([false, 'open', 1])
  })

  it('a comment that names the allowance allows nothing by itself', () => {
    const at = roomWithAPr()
    asks(at, questionWith(undefined))

    expect(chosen(at, '1', WITNESSES.map(witness => downgradeAction(CARD, witness, WITNESSES)).join('; ')).kind).toBe('done')

    expect(ownerAllowed(new BusDecisions(at.db), CARD, WITNESSES, WITNESSES)).toBe(false)
  })

  it.each(['yes', downgradeAction(CARD, WITNESSES[0]!, WITNESSES)])('an answer to a wait stored with no question (%s) allows nothing and says that intake asks again', (words) => {
    const at = roomWithAPr()
    const [wait] = witnessWait(at, WITNESSES, 'weaker', false)

    const outcome = answered(at, wait!, words)

    expect(outcome).toMatchObject({ kind: 'done', detail: expect.stringContaining('the next intake --admit or --amend asks again, with options') })
    expect([stateOf(at, wait!), decisionsOf(at), allows(at)]).toEqual(['closed', [], [false, false]])
  })

  it('stays open on a wait that asks about no witness, beside an open witness wait', () => {
    const at = roomWithAPr()
    witnessWait(at, WITNESSES, 'weaker')
    asks(at, questionWith('allow-downgrade'))

    expect(chosen(at, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining('asks about no weaker witness') })

    expect([stateOf(at, WAIT), unusedWords(at)]).toEqual(['open', 1])
  })
})

describe('a session offers itself no right', () => {
  it('a question written by a session with a merge or a downgrade action is refused', () => {
    const refusedIn = (action: OptionAction): string[][] => {
      const raw = JSON.stringify(questionWith(action))
      const launched = sessionQuestions(`\`\`\`question\n${raw}\n\`\`\``, { role: 'answer', start: 'launch-7', card: CARD, worktree: process.cwd() })
      const answering = answerQuestion(raw, { id: 'answer-7:1', card: CARD, worktree: process.cwd() })
      return [launched.refused.flatMap(({ reasons }) => reasons), 'refused' in answering ? answering.refused.reasons : []]
    }
    for (const action of ['merge', 'allow-downgrade', 'allow-growth'] as const) {
      const why = ['question.options[0].action: only the bus offers this action, never a session']
      expect(refusedIn(action), action).toEqual([why, why])
    }
    for (const action of ['review', 'answer', 'launch', 'widen', 'keep-open', 'window-takes'] as const)
      expect(refusedIn(action), action).toEqual([[], []])
  })
})
