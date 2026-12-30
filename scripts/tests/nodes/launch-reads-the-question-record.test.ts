import type { Question } from '../../core/ports/question.js'
import type { Contour } from '../../nodes/launch/card-lives.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OPEN_QUESTION, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SCOPE_WIDENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { KINDS_ONLY_THE_BUS_ASKS } from '../../core/ports/bus-questions.js'
import { parseQuestion, QUESTION_KINDS } from '../../core/ports/question.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { BUILT_HANDOFF_HEADING } from '../../nodes/launch/continuation.js'
import { heldSessionStop } from '../../nodes/launch/launch-holds.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { sessionQuestions } from '../../nodes/launch/session-questions.js'
import { ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { inRepositorySpelling } from '../../policy/session-question.js'
import { realSpelling } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from '../bus/merge-bench.js'
import { blockOf, questionBlock, questionRecord } from './question-report.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const HEADER = path.join(import.meta.dirname, '../../nodes/launch/header.md')

const CARD = 3088
const START = 'card.started:start-1'
const TREE = '/tree'
const FREE = 'scripts/core/quality/layer-map.ts'
const R1_PATH = 'eslint.config.mjs'
const KEPT_BY_OWNER_MERGES = 'scripts/ports/isolation.ts'
const KEPT_WITH_A_SPACE = '.claude/a b.md'
const NOT_WORDS_OF_A_TEXT = ['Dockerfile', 'docs/a b.md', 'app/[id]/page.ts']
const NOT_A_PATH = 'answer-executor.ts'
const CHOICE = 'which of the two readers holds the admission?'
const WIDEN = 'may the card edit one more file?'
const OWNER_WORDS = 'may the card be re-cut in two, drop its witness and grow the ratchet?'
const HANDOFF = [`current card: #${CARD}`, `queue: #${CARD}`, 'done: x', 'not done: x', 'delegation: none', 'next task: x', 'local decisions: none', 'owner waits: none', 'decisions: none', 'intake tokens: none', 'stop reason: a question', 'continue when: now'].join('\n')
const OLD_FORM = 'the question is a line of text, not a question block'
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'question-record-'))
  roots.push(root)
  return root
}

function treeWithTheAskedFiles(): string {
  const worktree = scratch()
  for (const file of [FREE, R1_PATH, KEPT_BY_OWNER_MERGES, KEPT_WITH_A_SPACE, ...NOT_WORDS_OF_A_TEXT]) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), 'export {}\n')
  }
  return worktree
}

const inTheTree = (tree: string, file: string): string => path.join(tree, file)
const throughTheParent = (tree: string, file: string): string => `../${path.basename(tree)}/${file}`

function throughALink(tree: string, file: string): string {
  const link = path.join(scratch(), 'link')
  symlinkSync(tree, link)
  return path.join(link, file)
}

class ContinuingStarter implements CardStarter, SessionContinuer {
  continued = 0

  constructor(private readonly worktree: string) {}

  start(card: QueuedCard): CardStart {
    return { kind: 'started', card: { session: 's-1', worktree: this.worktree, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}

  continueFrom(_card: QueuedCard, from: StartedCard): CardStart {
    this.continued += 1
    return { kind: 'started', card: { ...from, session: `s-c${this.continued}` } }
  }
}

interface Ended {
  stops: Record<string, unknown>[]
  waits: Record<string, unknown>[]
  widened: unknown[]
  continued: number
  start: string
  held: ReturnType<typeof heldSessionStop>
  worktree: string
}

type ReportBlock = string | ((worktree: string) => string)

async function sessionEndingOn(...blocks: readonly ReportBlock[]): Promise<Ended> {
  return sessionOfACardTouching(['scripts/a.ts'], ...blocks)
}

async function sessionOfACardTouching(touches: readonly string[], ...blocks: readonly ReportBlock[]): Promise<Ended> {
  return sessionOn('cheap', touches, ...blocks)
}

async function sessionOn(contour: Contour, touches: readonly string[], ...blocks: readonly ReportBlock[]): Promise<Ended> {
  return sessionUnder([], contour, touches, ...blocks)
}

async function sessionUnder(decisions: readonly number[], contour: Contour, touches: readonly string[], ...blocks: readonly ReportBlock[]): Promise<Ended> {
  const made = mergeBench()
  benches.push(made)
  const worktree = treeWithTheAskedFiles()
  const starter = new ContinuingStarter(worktree)
  const text = `card: #${CARD} a-card [implement/construct/M/${contour}/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${touches.join(', ')}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour, depends: [], admission: 'admission-1', text, textSha: textSha(text) }, legacy: false })
  made.tick()
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter, ladder: starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => false, handedOff: () => true, decisionsInForce: () => decisions.map(decisionId => ({ decisionId })), reportOf: () => `${HANDOFF}\n${blocks.map(block => typeof block === 'string' ? block : block(worktree)).join('\n')}\n`, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
  made.tick()
  const { dedupe_key: start } = made.db.prepare('SELECT dedupe_key FROM events WHERE type = ?').get(CARD_STARTED) as { dedupe_key: string }
  node.stopOverdue()
  made.tick()
  return { stops: eventsOf(made.db, CARD_STOPPED), waits: eventsOf(made.db, OWNER_WAIT_OPENED), widened: eventsOf(made.db, SCOPE_WIDENED).map(event => event.paths), continued: starter.continued, start, held: heldSessionStop(LAUNCH_BUS.launches(made.db), CARD), worktree }
}

const read = (report: string): ReturnType<typeof sessionQuestions> => sessionQuestions(report, { role: 'launch', card: CARD, start: START, worktree: TREE })
const asRead = (record: Question, at: number, start = START): Question => ({ ...record, id: `${start}:${at}`, card: CARD })
const named = (kinds: string): string[] => [...kinds.matchAll(/`([^`]+)`/g)].map(([, kind]) => kind!)

describe('the launch node reads the question record (#3088)', () => {
  it('a question record in the report stops the card and its wait carries the record', async () => {
    const first = questionRecord(CHOICE, { id: 'forged', card: 1, decision: 'D-441' })
    const second = questionRecord(WIDEN, { kind: 'card-recut', decision: 'D-442' })
    const ended = await sessionEndingOn(blockOf(JSON.stringify(first)), blockOf(JSON.stringify(second)))
    const records = [asRead(first, 1, ended.start), asRead(second, 2, ended.start)]

    expect(ended.continued).toBe(0)
    expect(ended.stops).toEqual([expect.objectContaining({ code: OPEN_QUESTION, reason: QUESTION_OWNER, blocker: `${CHOICE}; ${WIDEN}`, paths: [], widen: [], window: [{ question: CHOICE, decision: 'D-441' }], questions: records })])
    const texts = [`card #${CARD} session s-1 asks the window, under D-441: ${CHOICE}`, `card #${CARD} session s-1 asks: ${WIDEN}`]
    expect(ended.waits).toEqual([
      expect.objectContaining({ card: CARD, need: 'decision', text: texts[0], decision: 'D-441', question: { ...records[0], text: texts[0] } }),
      expect.objectContaining({ card: CARD, need: 'decision', text: texts[1], question: { ...records[1], text: texts[1] } }),
    ])
    expect(ended.waits[1]).not.toHaveProperty('decision')
  })

  it('the kind and the paths decide whose the question is and its words never do', async () => {
    for (const [kind, decider] of Object.entries(QUESTION_KINDS) as [Question['kind'], string][]) {
      const { stops } = await sessionEndingOn(questionBlock(CHOICE, { kind }))
      expect([kind, stops.map(stop => stop.reason)]).toEqual([kind, [decider === 'owner' ? QUESTION_OWNER : QUESTION_AGENT]])
    }
    const worded = await sessionEndingOn(questionBlock(`${OWNER_WORDS} It is about ${R1_PATH}.`))
    expect(worded.stops).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, code: OPEN_QUESTION, paths: [], widen: [] })])

    for (const file of [R1_PATH, `./${R1_PATH}`]) {
      const critical = await sessionEndingOn(questionBlock(CHOICE, { paths: [file], decision: 'D-441' }))
      expect(critical.stops).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, code: OPEN_QUESTION })])
      expect(critical.stops[0]).not.toHaveProperty('window')
      expect(critical.waits).toHaveLength(1)
      expect(critical.waits[0]).not.toHaveProperty('decision')
    }
  })

  it('a question a standing decision settles goes to the window under its number', async () => {
    const suite = 'contract/bus-adapter-suite.json'
    const pack = 'scripts/tests/mutations/bus-9001.test.ts'
    const edits = 'scripts/tests/mutations/bus-9001.json'
    const inTree = { [suite]: '[]\n', [pack]: 'export {}\n', [edits]: '[{"file":"scripts/core/db.ts"}]', 'contract/module-files.json': '{"bus":["scripts/core/db.ts"]}' }
    const joins = (worktree: string): string => {
      for (const [file, text] of Object.entries(inTree)) {
        mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
        writeFileSync(path.join(worktree, file), text)
      }
      return questionBlock(CHOICE, { kind: 'owner-kept-decision', paths: [suite, pack, edits] })
    }
    const settled = await sessionUnder([1251], 'cheap', ['scripts/a.ts'], joins)
    expect(settled.stops).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, window: [{ question: CHOICE, decision: 'D-1251' }] })])
    expect(settled.waits).toEqual([expect.objectContaining({ decision: 'D-1251' })])
    const asked = await sessionUnder([], 'cheap', ['scripts/a.ts'], joins)
    expect(asked.stops).toEqual([expect.objectContaining({ reason: QUESTION_OWNER })])
    expect(asked.waits[0]).not.toHaveProperty('decision')
  })

  it('a question is read by the contract of the role its card runs on', async () => {
    const { ladder } = ROLE_CONTRACTS
    const kept = ladder.decides
    ladder.decides = ['agent-question']
    try {
      const refused = await sessionOn('ladder', ['scripts/a.ts'], questionBlock(CHOICE))
      expect(refused.stops).toEqual([expect.objectContaining({ blocker: expect.stringContaining('the role ladder decides agent-question itself') })])
      expect(refused.stops[0]).not.toHaveProperty('questions')
      const launched = await sessionOn('cheap', ['scripts/a.ts'], questionBlock(CHOICE))
      expect(launched.stops).toEqual([expect.objectContaining({ blocker: CHOICE })])
    }
    finally {
      ladder.decides = kept
    }
  })

  it('a refused record and an old question line open a wait with the raw text and the reasons', async () => {
    const { why: _why, ...noReason } = questionRecord(CHOICE, { kind: 'ratchet-growth' })
    const raw = JSON.stringify(noReason)
    const owners = await sessionEndingOn(blockOf(raw))
    expect(owners.stops).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, code: OPEN_QUESTION, blocker: `${raw}; the question record is refused: question.why: missing` })])
    expect(owners.stops[0]).not.toHaveProperty('questions')
    expect(owners.waits).toEqual([expect.objectContaining({ text: `card #${CARD} session s-1 asks: ${raw}; the question record is refused: question.why: missing` })])
    expect(owners.waits[0]).toMatchObject({ question: { kind: 'owner-kept-decision', options: [{ label: 'go on' }, { label: 'do not go on' }] } })

    const windows = await sessionEndingOn(blockOf(JSON.stringify({ ...noReason, kind: 'agent-question' })))
    expect(windows.stops).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, code: OPEN_QUESTION })])

    for (const line of [`question: ${OWNER_WORDS}\n(a) yes`, `window-question: the touches do not cover ${FREE}; widen them · D-441`]) {
      const old = await sessionEndingOn(line)
      expect(old.widened).toEqual([])
      expect(old.stops).toEqual([expect.objectContaining({ reason: QUESTION_AGENT, code: OPEN_QUESTION, blocker: expect.stringContaining(line) })])
      expect(old.waits).toEqual([expect.objectContaining({ text: expect.stringContaining(`${line}; the question record is refused: ${OLD_FORM}`) })])
    }
  })

  it('only an outside-touches question is settled by widening its paths', async () => {
    const asked = questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE] })
    const settled = await sessionEndingOn(asked)
    expect(settled).toMatchObject({ continued: 1, stops: [], waits: [], widened: [[FREE]] })

    for (const kind of ['agent-question', 'witness-moved'] as const) {
      const choice = await sessionEndingOn(questionBlock(CHOICE, { kind, paths: [FREE] }))
      expect(choice).toMatchObject({ continued: 0, widened: [], stops: [{ reason: QUESTION_AGENT, code: OPEN_QUESTION, blocker: CHOICE }] })
      expect(choice.waits).toHaveLength(1)
    }

    const mixed = await sessionEndingOn(asked, questionBlock(CHOICE))
    expect(mixed).toMatchObject({ continued: 0, widened: [], stops: [{ code: OPEN_QUESTION, blocker: CHOICE }] })
    expect(mixed.waits.map(wait => wait.text)).toEqual([expect.stringContaining(CHOICE)])

    const kept = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE, KEPT_BY_OWNER_MERGES] }))
    expect(kept).toMatchObject({ continued: 0, widened: [], stops: [{ reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES, widen: [KEPT_BY_OWNER_MERGES] }] })

    const beside = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [KEPT_BY_OWNER_MERGES] }), questionBlock(CHOICE))
    expect(beside).toMatchObject({ continued: 0, stops: [{ code: OPEN_QUESTION, widen: [KEPT_BY_OWNER_MERGES] }] })
    expect(beside.waits.filter(wait => wait.question !== undefined)).toHaveLength(2)

    const dropped = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE, NOT_A_PATH] }))
    expect(dropped).toMatchObject({ continued: 0, widened: [], stops: [{ dropped: [NOT_A_PATH] }] })
    expect(dropped.waits).toHaveLength(1)
  })

  it('two questions naming one path ask for it once', async () => {
    const twice = (file: string): string[] => [WIDEN, CHOICE].map(text => questionBlock(text, { kind: 'outside-touches', paths: [file] }))
    const settled = await sessionEndingOn(...twice(FREE))
    expect(settled).toMatchObject({ continued: 1, stops: [], waits: [], widened: [[FREE]] })

    const kept = await sessionEndingOn(...twice(KEPT_BY_OWNER_MERGES))
    expect(kept).toMatchObject({ continued: 0, widened: [], stops: [{ code: OUTSIDE_TOUCHES, paths: [KEPT_BY_OWNER_MERGES], widen: [KEPT_BY_OWNER_MERGES] }] })
  })

  it('a path no text reader takes for a path is widened, kept or dropped as a whole', async () => {
    const settled = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE, ...NOT_WORDS_OF_A_TEXT] }))
    expect(settled).toMatchObject({ continued: 1, stops: [], waits: [], widened: [[FREE, ...NOT_WORDS_OF_A_TEXT]] })

    const missing = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE, 'Makefile', 'no such/a b.md'] }))
    expect(missing).toMatchObject({ continued: 0, widened: [], stops: [{ code: OPEN_QUESTION, dropped: ['Makefile', 'no such/a b.md'] }] })
    expect(missing.waits).toHaveLength(1)

    const kept = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [KEPT_WITH_A_SPACE] }))
    expect(kept).toMatchObject({ continued: 0, widened: [], stops: [{ code: OUTSIDE_TOUCHES, widen: [KEPT_WITH_A_SPACE] }], held: { code: OUTSIDE_TOUCHES, paths: [KEPT_WITH_A_SPACE] } })
  })

  it('every spelling of a kept path stops the card, and the bus records one spelling', async () => {
    for (const file of [`./${KEPT_BY_OWNER_MERGES}`, 'scripts/core/../ports/isolation.ts']) {
      const kept = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [file, KEPT_BY_OWNER_MERGES] }))
      expect(kept).toMatchObject({ continued: 0, widened: [], stops: [{ code: OUTSIDE_TOUCHES, widen: [KEPT_BY_OWNER_MERGES], questions: [{ paths: [KEPT_BY_OWNER_MERGES] }] }] })
    }
    const free = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [`./${FREE}`] }))
    expect(free).toMatchObject({ continued: 1, stops: [], widened: [[FREE]] })

    for (const spelled of [inTheTree, throughTheParent]) {
      const kept = await sessionEndingOn(tree => questionBlock(WIDEN, { kind: 'outside-touches', paths: [spelled(tree, KEPT_BY_OWNER_MERGES)] }))
      expect(kept).toMatchObject({ continued: 0, widened: [], stops: [{ code: OUTSIDE_TOUCHES, widen: [KEPT_BY_OWNER_MERGES] }] })
    }
    const elsewhere = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [`/elsewhere/${FREE}`] }))
    expect(elsewhere).toMatchObject({ continued: 0, widened: [], stops: [{ code: OPEN_QUESTION, dropped: [`/elsewhere/${FREE}`] }] })
    expect(elsewhere.waits).toHaveLength(1)
  })

  it('a path of risk R1 makes the question the owner\'s however the session spells it', async () => {
    for (const spelled of [inTheTree, throughTheParent, throughALink]) {
      const critical = await sessionEndingOn(tree => questionBlock(CHOICE, { paths: [spelled(tree, R1_PATH)], decision: 'D-441' }))
      expect(critical.stops).toEqual([expect.objectContaining({ reason: QUESTION_OWNER, code: OPEN_QUESTION, questions: [expect.objectContaining({ paths: [R1_PATH] })] })])
      expect(critical.stops[0]).not.toHaveProperty('window')
      expect(critical.waits).toHaveLength(1)
      expect(critical.waits[0]).not.toHaveProperty('decision')
    }
  })

  it('a question naming a path of risk R1 the card already holds stays the owner\'s and widens nothing', async () => {
    const held = await sessionOfACardTouching(['scripts/a.ts', R1_PATH], questionBlock(WIDEN, { kind: 'outside-touches', paths: [FREE, R1_PATH] }))
    expect(held).toMatchObject({ continued: 0, widened: [], stops: [{ reason: QUESTION_OWNER }] })
    expect(held.waits).toHaveLength(1)
  })

  it('a file that is not there yet is spelled from the tree, whichever of the two is named through a link', () => {
    const tree = realpathSync(scratch())
    const link = path.join(scratch(), 'link')
    symlinkSync(tree, link)
    for (const [worktree, spelled] of [[link, tree], [tree, link]]) {
      expect(inRepositorySpelling(worktree!, `${spelled}/.github/workflows/new.yml`, realSpelling)).toBe('.github/workflows/new.yml')
      expect(inRepositorySpelling(worktree!, `${spelled}/scripts/new/`, realSpelling)).toBe('scripts/new/')
    }
  })

  it('a file of the tree that is itself a link keeps its own name', () => {
    const tree = realpathSync(scratch())
    const link = path.join(scratch(), 'link')
    symlinkSync(tree, link)
    const shared = path.join(scratch(), 'shared.mjs')
    writeFileSync(shared, 'export {}\n')
    symlinkSync(shared, path.join(tree, R1_PATH))
    expect(inRepositorySpelling(link, path.join(tree, R1_PATH), realSpelling)).toBe(R1_PATH)
  })

  it('a path outside the tree is recorded in one spelling too', async () => {
    const elsewhere = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: ['/elsewhere/./a.ts', '/elsewhere/b/../a.ts', '../beside/./a.ts'] }))
    expect(elsewhere).toMatchObject({ continued: 0, widened: [], stops: [{ dropped: ['/elsewhere/a.ts', '../beside/a.ts'], questions: [{ paths: ['/elsewhere/a.ts', '../beside/a.ts'] }] }] })
  })

  it('a directory the card asks for with a trailing slash is widened', async () => {
    const directory = `${path.dirname(FREE)}/`
    const settled = await sessionEndingOn(tree => questionBlock(WIDEN, { kind: 'outside-touches', paths: [directory, `${tree}/${directory}`] }))
    expect(settled).toMatchObject({ continued: 1, stops: [], widened: [[directory]] })
  })

  it('a refused block beside a question about a kept path opens the waits of both', async () => {
    const both = await sessionEndingOn(questionBlock(WIDEN, { kind: 'outside-touches', paths: [KEPT_BY_OWNER_MERGES] }), blockOf('{'))
    expect(both).toMatchObject({ continued: 0, widened: [], stops: [{ code: OPEN_QUESTION, widen: [KEPT_BY_OWNER_MERGES] }] })
    expect(both.waits.map(wait => wait.text)).toEqual([expect.stringContaining(WIDEN), expect.stringContaining('{; the question record is refused: the question block is not JSON')])
  })

  it('the example in the launch header is a record the contract accepts', () => {
    const header = readFileSync(HEADER, 'utf8')
    const [example, ...others] = [...header.matchAll(/^```question\n([\s\S]*?)\n```$/gm)].map(([, body]) => body!)
    expect(others).toEqual([])
    const record = JSON.parse(example!) as Question
    expect(parseQuestion(record)).toEqual({ record })
    expect(read(blockOf(example!))).toEqual({ records: [asRead(record, 1)], refused: [] })

    for (const decider of ['owner', 'window']) {
      const listed = new RegExp(`^- the ${decider} decides: (.*)$`, 'm').exec(header)?.[1] ?? ''
      expect(named(listed)).toEqual(Object.entries(QUESTION_KINDS).filter(([kind, by]) => by === decider && !(KINDS_ONLY_THE_BUS_ASKS as readonly string[]).includes(kind)).map(([kind]) => kind))
    }
    expect(header).not.toMatch(/`(?:window-)?question:/)
  })
})

describe('the question blocks of a report', () => {
  const record = questionRecord(CHOICE)

  it.each([
    ['an unclosed fence', `\`\`\`question\n${JSON.stringify(record)}`, JSON.stringify(record), ['the question block has no closing fence']],
    ['a body that is not JSON', blockOf('{ "kind": "ratchet-growth", }'), '{ "kind": "ratchet-growth", }', ['the question block is not JSON']],
    ['a list', blockOf('[]'), '[]', ['question: expected an object']],
    ['null', blockOf('null'), 'null', ['question: expected an object']],
  ])('%s is refused with its raw text', (_which, report, raw, reasons) => {
    expect(read(report)).toEqual({ records: [], refused: [{ raw, reasons: expect.arrayContaining(reasons), owners: false }] })
  })

  it('a block with CRLF line ends or a longer fence is read, and the text around it is not', () => {
    expect(read(`done: x\r\n${questionBlock(CHOICE).replaceAll('\n', '\r\n')}\r\nresult: x\r\n`)).toEqual({ records: [asRead(record, 1)], refused: [] })
    expect(read(`\`\`\`\`question\n${JSON.stringify(record)}\n\`\`\`\``)).toEqual({ records: [asRead(record, 1)], refused: [] })
  })

  it.each([
    ['tildes', '~~~question', '~~~'],
    ['longer tildes', '~~~~ question', '~~~~~'],
    ['a longer info string', '```question json', '```'],
    ['an info string with attributes', '```question{json}', '```'],
    ['a capital letter', '```Question', '```'],
  ])('a block fenced with %s is read, or refused when it is broken', (_which, open, close) => {
    expect(read(`${open}\n${JSON.stringify(record)}\n${close}\n`)).toEqual({ records: [asRead(record, 1)], refused: [] })
    expect(read(`${open}\n{\n${close}\n`).refused).toMatchObject([{ raw: '{' }])
  })

  it('a block indented under a list item is read', () => {
    const indented = questionBlock(CHOICE).split('\n').map(line => `   ${line}`).join('\n')
    expect(read(`- the question:\n${indented}\n- result: x\n`)).toEqual({ records: [asRead(record, 1)], refused: [] })
  })

  it('a line with an info string or a fence of the other kind does not close a question block', () => {
    for (const inner of ['```json', '~~~'])
      expect(read(`\`\`\`question\n{\n${inner}\n}\n\`\`\``)).toMatchObject({ records: [], refused: [{ raw: `{\n${inner}\n}` }] })
  })

  it('a fence of another name that starts with the word is not a question', () => {
    expect(read(`\`\`\`question-notes\n${JSON.stringify(record)}\n\`\`\``)).toEqual({ records: [], refused: [] })
  })

  it('a block quoted inside another fence is not a question', () => {
    expect(read(`~~~md\n${questionBlock(CHOICE)}\n~~~\n`)).toEqual({ records: [], refused: [] })
    expect(read(`\`\`\`\`md\n${questionBlock(CHOICE)}\n\`\`\`\`\n`)).toEqual({ records: [], refused: [] })
  })

  it('a shorter fence closed inside a longer one does not end it', () => {
    expect(read(`\`\`\`\`md\n\`\`\`json\n{}\n\`\`\`\n${questionBlock(CHOICE)}\n\`\`\`\`\n`)).toEqual({ records: [], refused: [] })
  })

  it('a question line beside a block is not a second question, and a refused block keeps its place in the ids', () => {
    expect(read(`question: ${WIDEN}\n${blockOf('{')}\n${questionBlock(CHOICE)}`)).toMatchObject({ records: [asRead(record, 2)], refused: [{ raw: '{' }] })
  })

  it('nothing after the heading of the handoff the bus built is read, and no report asks nothing', () => {
    expect(read(`done: x\n${BUILT_HANDOFF_HEADING}\n${questionBlock(CHOICE)}\nquestion: ${WIDEN}`)).toEqual({ records: [], refused: [] })
    expect(sessionQuestions(null, { role: 'launch', card: CARD, start: START, worktree: TREE })).toEqual({ records: [], refused: [] })
  })

  it('each old line with its continuation is one refused question', () => {
    expect(read('question: one\n(a) yes\nwindow-question: two · D-1\n\nverification: run').refused.map(each => each.raw)).toEqual(['question: one\n(a) yes', 'window-question: two · D-1'])
  })
})
