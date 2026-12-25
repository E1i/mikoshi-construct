import type { Question } from '../../scripts/core/question.js'
import type { RequestOutcome, RequestTools } from '../../scripts/window/window-requests.js'
import type { AdmitResult } from '../../src/commands/intake/admit.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readContourSchema, violations } from '../../scripts/contract/contours.js'
import { BUS_DB_VARIABLE } from '../../scripts/core/bus-path.js'
import { registerCardFunctions } from '../../scripts/core/card-functions.js'
import { CARD_WAITING } from '../../scripts/core/events.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../scripts/core/inbox.js'
import { ownerOptionForm } from '../../scripts/core/owner-commands.js'
import { parseQuestion } from '../../scripts/core/question.js'
import { Rejection } from '../../scripts/core/stored-event.js'
import * as intake from '../../scripts/intake/bus-intake.js'
import { runOwnerAnswer } from '../../scripts/owner/answer-process.js'
import { decisionsFileOf } from '../../scripts/policy/decisions/decisions.js'
import { BusDecisions } from '../../scripts/policy/decisions/index.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../scripts/policy/decisions/projection.js'
import { busOnFakeStore, composeBusOnFakeStore, decisionEventReadsOnFakeStore, intakeOnFakeStore, windowRequestBusOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../../scripts/tests/bus/merge-bench.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../scripts/tests/bus/window-requests-on.js'
import { blocksJsonOfLine } from '../../src/card/grammar.js'
import { printAdmit, runAdmit } from '../../src/commands/intake/admit.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { events } = BUS_CONTRACT
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, () => []),
})

const NOW = new Date('2026-12-25T09:00:00.000Z')
const CARD = 80
const RUN = 'pnpm exec vitest run scripts/tests/a.test.ts -t'
const STRONG = [`\`${RUN} 'the change'\` exits 0; red on main`, `\`${RUN} 'the other change'\` exits 0; red on main`] as const
const WEAK = [`\`${RUN} 'the change'\` exits 0`, `\`${RUN} 'the other change'\` exits 0`] as const
const NAMES_TWO_FILES = `\`pnpm exec vitest run scripts/tests/a.test.ts scripts/tests/gone.test.ts -t 'the change'\` exits 0; red on main`
const ALLOW = '1'
const KEEP = '2'

interface World {
  db: DatabaseSync
  root: string
  busPath: string
}

const closers: (() => void)[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  closers.splice(0).reverse().forEach(close => close())
})

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'downgrade-by-option-'))
  closers.push(() => rmSync(root, { recursive: true, force: true }))
  for (const [folder, file] of [['src/board', 'run.ts'], ['scripts/tests', 'a.test.ts']] as const) {
    mkdirSync(path.join(root, 'repo', folder), { recursive: true })
    writeFileSync(path.join(root, 'repo', folder, file), '')
  }
  mkdirSync(path.join(root, '.construct', 'parking'), { recursive: true })
  const busPath = path.join(root, 'bus.db')
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
  vi.stubEnv('HOME', root)
  writeFileSync(decisionsFileOf(busPath), '')
  const db = composeBus(openBus(busPath))
  closers.push(() => db.close())
  return { db, root, busPath }
}

function admit({ db, root }: World, witnesses: readonly string[], run: Partial<Parameters<typeof runAdmit>[0]> = {}): AdmitResult {
  const body = `card: #${CARD} clean-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: src/board/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n\nWitnesses:\n${witnesses.map(witness => `- ${witness}\n`).join('')}`
  const result = runAdmit({ file: path.join(root, `${CARD}.md`), body, dir: path.join(root, 'repo'), dryRun: false, autoConfirm: true, parkingRoot: path.join(root, '.construct', 'parking'), events: busCardEvents(db), admissions: busCardAdmissions(db), cardStates: () => cardStatesOfTheBus(db), decisions: new BusDecisions(db), ...run }, () => NOW)
  reduce(db, 'pending', projectionsOnTheFake())
  return result
}

function openWaits({ db }: World): string[] {
  return cardBusOnTheFake(db).openWaitsOfCard(CARD).map(({ id }) => id)
}

function questionsAsked({ db }: World): Question[] {
  return events(db, { types: [CARD_WAITING], card: CARD }).flatMap(({ data }) => data?.questions as Question[])
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function answered(at: World, wait: string, ...said: string[]): RequestOutcome {
  const clock = (): Date => NOW
  const channel = path.join(at.root, 'channel')
  const lines: string[] = []
  expect(runOwnerAnswer([wait, ...said], at.db, channel, NOW, line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS)), lines.join('\n')).toBe(0)
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.db, at.busPath, clock, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.db, at.busPath, clock, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const [outcome] = new WindowRequests(at.db, clock, tools, WINDOW_REQUEST_BUS, channel, () => null, at.root, {} as never).run()
  reduce(at.db, 'pending', projectionsOnTheFake())
  expect(outcome!.kind, outcome!.detail).toBe('done')
  return outcome!
}

function printed(result: AdmitResult): string {
  const lines: string[] = []
  for (const plain of [true, false])
    printAdmit(createUi(resolveTheme({ plain }), line => lines.push(line)), result)
  return lines.join('\n')
}

function lowered(admittedWith: readonly string[], amendedTo: readonly string[]): World {
  const at = world()
  expect(admit(at, admittedWith)).toMatchObject({ status: 'admitted' })
  expect(admit(at, amendedTo)).toMatchObject({ status: 'ownerWait' })
  return at
}

describe('a weaker witness is allowed by an option', () => {
  it('only the allow option lets the weaker witness in and a yes in the comment does not', () => {
    const kept = lowered([STRONG[0]], [WEAK[0]])
    answered(kept, openWaits(kept)[0]!, KEEP, 'yes, allow it: разрешить понижение свидетеля #80 W1')
    expect(admit(kept, [WEAK[0]])).toMatchObject({ status: 'ownerWait' })
    expect([openWaits(kept), questionsAsked(kept)]).toEqual([[], [expect.anything()]])

    const allowed = lowered([STRONG[0]], [WEAK[0]])
    answered(allowed, openWaits(allowed)[0]!, ALLOW, 'no, keep it')
    expect(admit(allowed, [WEAK[0]])).toMatchObject({ status: 'admitted' })
  })

  it('two weakened witnesses are asked and answered one by one', () => {
    const at = lowered(STRONG, WEAK)
    const waits = openWaits(at)
    const [event] = events(at.db, { types: [CARD_WAITING], card: CARD })
    expect(waits).toEqual([`W${event!.id}.1`, `W${event!.id}.2`])

    answered(at, waits[0]!, ALLOW)
    expect(openWaits(at)).toEqual([waits[1]])
    expect(admit(at, WEAK)).toMatchObject({ status: 'ownerWait', actions: [`разрешить понижение свидетеля #${CARD} W2`] })
    expect(admit(at, [WEAK[0], STRONG[1]])).toMatchObject({ status: 'admitted' })
    expect(questionsAsked(at)).toHaveLength(2)
  })

  it('the question intake writes is accepted by the question contract', () => {
    const at = lowered(STRONG, WEAK)
    const questions = questionsAsked(at)

    expect(questions.map(question => violations(question, readContourSchema('question')))).toEqual([[], []])
    expect(questions.map(parseQuestion)).toEqual(questions.map(record => ({ record })))
    expect(questions).toMatchObject(STRONG.map((old, index) => ({ kind: 'dropped-witness', card: CARD, recommended: 2, text: `card #${CARD} weakens its witness W${index + 1}; old: ${old}; new: ${WEAK[index]}`, options: [{ action: 'allow-downgrade' }, { label: 'keep the old one' }] })))
    expect(questions[0]!.options[1]).not.toHaveProperty('action')
  })
})

describe('what intake asks about a weakened witness', () => {
  it('one weakened witness is asked under the id of its event, and the same body asks it once', () => {
    const at = lowered([STRONG[0]], [WEAK[0]])
    const [event] = events(at.db, { types: [CARD_WAITING], card: CARD })
    expect(admit(at, [WEAK[0]])).toMatchObject({ status: 'ownerWait' })
    expect([openWaits(at), questionsAsked(at).length]).toEqual([[`W${event!.id}`], 1])
  })

  it('a kept witness is not asked again beside a new one, which is asked alone', () => {
    const at = lowered(STRONG, [WEAK[0], STRONG[1]])
    answered(at, openWaits(at)[0]!, KEEP)

    expect(admit(at, WEAK)).toMatchObject({ status: 'ownerWait', downgrades: [...STRONG] })

    expect(questionsAsked(at).map(({ id }) => id)).toEqual([`dropped-witness-${CARD}-W1`, `dropped-witness-${CARD}-W2`])
    expect(openWaits(at)).toHaveLength(1)
  })

  it('only a run that leaves a wait open tells the owner to answer by an option', () => {
    const at = lowered([STRONG[0]], [WEAK[0]])
    const open = printed(admit(at, [WEAK[0]]))
    expect(open).toContain(ownerOptionForm(`#${CARD}`))
    expect(open).toContain('is in the bus')

    const dry = printed(admit(at, [WEAK[0]], { dryRun: true }))
    const noBus = printed(admit(at, [WEAK[0]], { events: undefined }))
    expect(dry).not.toContain(ownerOptionForm(`#${CARD}`))
    expect(noBus).toContain('no bus is wired')
    answered(at, openWaits(at)[0]!, KEEP)
    const kept = printed(admit(at, [WEAK[0]]))
    const keptDry = printed(admit(at, [WEAK[0]], { dryRun: true }))
    expect(kept).toContain('the owner answered to keep the old witness, so no wait was opened')
    expect(keptDry).toContain('no owner wait')
    for (const lines of [dry, noBus, kept, keptDry]) {
      expect(lines).toContain('разрешить понижение свидетеля #80 W1')
      expect(lines).not.toContain(ownerOptionForm(`#${CARD}`))
      expect(lines).not.toContain('is in the bus')
    }
  })

  it('an allowed witness is let in still weaker without a question, and the option says so', () => {
    const at = lowered([STRONG[0]], [WEAK[0]])
    expect(questionsAsked(at)[0]!.options[0]!.effect).toContain('a later, still weaker one, without a question')
    answered(at, openWaits(at)[0]!, ALLOW)

    expect(admit(at, [WEAK[1]])).toMatchObject({ status: 'admitted' })
    expect(questionsAsked(at)).toHaveLength(1)
  })

  it('a removed witness is asked with nothing in its place', () => {
    const at = lowered(STRONG, [STRONG[0]])
    expect(questionsAsked(at).map(({ text }) => text)).toEqual([`card #${CARD} weakens its witness W2; old: ${STRONG[1]}; new: no witness in its place`])
  })

  it('a witness that moves up as another one is removed is not named as the weaker one', () => {
    const at = lowered(STRONG, [STRONG[1]])
    expect(questionsAsked(at).map(({ text }) => text)).toEqual([`card #${CARD} weakens its witness W1; old: ${STRONG[0]}; new: no witness in its place`])
  })

  it('an old witness intake finds unfit is recommended to be let go, and the reason says so', () => {
    const at = world()
    const second = path.join(at.root, 'repo', 'scripts', 'tests', 'gone.test.ts')
    writeFileSync(second, '')
    expect(admit(at, [NAMES_TWO_FILES])).toMatchObject({ status: 'admitted' })
    rmSync(second)
    expect(admit(at, [WEAK[0]])).toMatchObject({ status: 'ownerWait' })
    expect(questionsAsked(at)).toMatchObject([{ recommended: 1, why: expect.stringContaining('found the old witness unfit') }])
  })
})
