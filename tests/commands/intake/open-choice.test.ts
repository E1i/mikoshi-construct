import type { CardEvent } from '../../../src/card/grammar.js'
import type { AdmitOptions, AdmitResult, JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { AmendFlags } from '../../../src/commands/intake/amend.js'
import type { CardAdmissionsPort, CardEventPort, IntakeOptions, IntakeResult, RecordedIntake } from '../../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { printAdmit, runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { parseDraft } from '../../../src/commands/intake/draft.js'
import { INTAKE_EXIT, printIntake, runIntake } from '../../../src/commands/intake/index.js'
import { createUi } from '../../../src/ui/console.js'
import { resolveTheme } from '../../../src/ui/theme.js'

const NOW = new Date('2026-12-23T09:00:00.000Z')
const WAIT = 'Q7'
const CHECKED = 'read the module boundaries and the path the task names'
const OPEN = { question: 'who writes the wait', options: ['the bus port', 'the window'] }
const ANSWERED = { ...OPEN, answer: 'the bus port', by: 'owner' }
const OPEN_LINE = 'who writes the wait — options: the bus port | the window'
const UNCLEAR = { field: 'touches', reason: 'the second file is not named' }
const WHOLE = 'the two sides read one shape'
const CARD = { name: 'one-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['a.ts'], task: 'Do it.', witnesses: ['`test -f a.ts` passes'] }
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

interface World { dir: string, parking: string, events: CardEvent[], waits: string[], port: CardEventPort }

function world(): World {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'open-choice-'))
  dirs.push(dir)
  writeFileSync(path.join(dir, 'a.ts'), '')
  const parking = path.join(dir, 'parking')
  mkdirSync(parking)
  const events: CardEvent[] = []
  const waits: string[] = []
  const port = Object.assign((event: CardEvent) => {
    events.push(event)
  }, {
    ownerWait: (text: string) => {
      waits.push(text)
      return WAIT
    },
  })
  return { dir, parking, events, waits, port }
}

function intake(w: World, draft: Record<string, unknown>, options: Partial<IntakeOptions> = {}): IntakeResult {
  return runIntake({ draft: '-', taken: path.join(w.dir, 'a.ts'), parking: w.parking, parkingRoot: w.parking, contourMap: path.join(w.dir, 'none.md'), dir: w.dir, dryRun: false, autoConfirm: true, readStdin: () => JSON.stringify(draft), events: w.port, ...options })
}

function admit(w: World, header: { size?: string, touches?: string, depends?: string }, body: string, options: Partial<AdmitOptions> = {}): AdmitResult {
  const file = path.join(w.parking, '80.md')
  writeFileSync(file, `card: #80 parked-card [implement/runner/${header.size ?? 'S'}/cheap/auto] · depends ${header.depends ?? '—'} · blocks —\nbranch: feat/parked-card\ntouches: ${header.touches ?? 'a.ts'}\ncontinue: stop\nwho: shift\n\nDo it.\n\nWitnesses:\n- \`test -f a.ts\` passes\n${body}`)
  return runAdmit({ file, dir: w.dir, dryRun: false, autoConfirm: true, parkingRoot: w.parking, contourMap: path.join(w.dir, 'none.md'), events: w.port, ...options }, () => NOW)
}

function openOf(result: IntakeResult | AdmitResult): string[] {
  return 'open' in result ? result.open : []
}

function printed(plain: boolean, print: (ui: ReturnType<typeof createUi>) => number): { text: string, exit: number } {
  const lines: string[] = []
  const exit = print(createUi(resolveTheme({ plain }), (text: string) => {
    lines.push(text)
  }))
  return { text: lines.join(''), exit }
}

function archivedIs(...ids: number[]): CardAdmissionsPort {
  return Object.assign(() => null, { archivedCards: () => ids })
}

describe('an open choice is asked at slicing', () => {
  it('a draft with an unclear field or an unanswered choice admits nothing and opens one owner wait for the whole draft', () => {
    const w = world()
    const second = { question: 'which file', options: ['a.ts', 'b.ts'] }
    const result = intake(w, { choices: [OPEN, ANSWERED, second], cards: [CARD, { ...CARD, name: 'two-card', task: 'Do the other.', unclear: [UNCLEAR] }] })
    const open = [OPEN_LINE, 'which file — options: a.ts | b.ts', 'two-card: touches — the second file is not named']
    expect(result).toMatchObject({ status: 'openChoices', open, wait: WAIT })
    expect(w.waits).toEqual([`The draft of one-card, two-card is not admitted until its open choices are settled: ${open.map((line, at) => `(${at + 1}) ${line}`).join('; ')}. Settle all of them in one answer`])
    expect(w.events).toEqual([])
    expect(readdirSync(w.parking)).toEqual([])

    const unclearAlone = world()
    expect(openOf(intake(unclearAlone, { choices: [], choicesChecked: CHECKED, cards: [{ ...CARD, unclear: [UNCLEAR] }] }))).toEqual(['one-card: touches — the second file is not named'])
    expect([unclearAlone.waits.length, unclearAlone.events.length]).toEqual([1, 0])

    const choiceAlone = world()
    expect(openOf(intake(choiceAlone, { choices: [OPEN], cards: [CARD] }))).toEqual([OPEN_LINE])
    expect([choiceAlone.waits.length, choiceAlone.events.length]).toEqual([1, 0])
  })

  it('a draft whose choices are all answered is admitted and asks nobody', () => {
    const w = world()
    expect(intake(w, { choices: [ANSWERED], cards: [CARD] }).status).toBe('written')
    expect(w.events.map(event => event.type)).toEqual(['card.admitted'])
    expect(w.waits).toEqual([])
  })

  it('a dry run names the open choices, exits as a wait and opens none', () => {
    const w = world()
    const result = intake(w, { choices: [OPEN], cards: [CARD] }, { dryRun: true })
    expect(result).toMatchObject({ status: 'dryRun', open: [OPEN_LINE] })
    expect(printed(true, ui => printIntake(ui, result))).toEqual({ text: expect.stringContaining(`  - ${OPEN_LINE}`), exit: INTAKE_EXIT.waiting })
    expect(w.waits).toEqual([])
    const settled = intake(w, { choices: [ANSWERED], cards: [CARD] }, { dryRun: true })
    expect(printed(true, ui => printIntake(ui, settled)).exit).toBe(INTAKE_EXIT.dryRun)
  })

  it('a run with no bus wired holds the draft and says that nobody was asked', () => {
    const w = world()
    const result = intake(w, { choices: [OPEN], cards: [CARD] }, { events: undefined })
    expect(result).toMatchObject({ status: 'openChoices', wait: null })
    expect(readdirSync(w.parking)).toEqual([])
    for (const plain of [true, false])
      expect(printed(plain, ui => printIntake(ui, result))).toEqual({ text: expect.stringContaining('No owner wait'), exit: INTAKE_EXIT.waiting })
  })

  it('both renderings name the wait and count the choices', () => {
    const w = world()
    const one = intake(w, { choices: [OPEN], cards: [CARD] })
    const two = intake(w, { choices: [OPEN, { ...OPEN, question: 'who reads it' }], cards: [CARD] })
    for (const plain of [true, false]) {
      expect(printed(plain, ui => printIntake(ui, one)).text).toMatch(/1 open choice to settle.*asked once, in Q7/)
      expect(printed(plain, ui => printIntake(ui, two)).text).toContain('2 open choices to settle')
    }
  })

  it('an unclear field that only slicing adds holds the draft', () => {
    const w = world()
    const touches = ['scripts/core/queue.ts', 'scripts/core/decisions/inbox.ts', 'tests/queue.test.ts']
    for (const touch of touches) {
      mkdirSync(path.dirname(path.join(w.dir, touch)), { recursive: true })
      writeFileSync(path.join(w.dir, touch), touch === touches[0] ? 'import { inboxOf } from \'./decisions/inbox.js\'\n' : '')
    }
    const result = intake(w, { choices: [], choicesChecked: CHECKED, cards: [{ ...CARD, touches, witnesses: ['`test -f tests/queue.test.ts` passes'] }] })
    expect(result).toMatchObject({ status: 'openChoices', cards: [{ unclear: [] }], wait: WAIT })
    expect(openOf(result)).toEqual([expect.stringMatching(/^one-card-slice-\d: witnesses — no witness of one-card names a test of slice/)])
    expect(w.events).toEqual([])
  })

  it('a depends on a card of the archive or on a sibling by its number is no open choice', () => {
    const w = world()
    const archived = { ...CARD, depends: ['#50'] }
    const options = { cardStates: () => new Map<string, string>(), admissions: archivedIs(50) }
    expect(openOf(intake(w, { choices: [], choicesChecked: CHECKED, cards: [archived] }, { ...options, dryRun: true }))).toEqual([])
    const [first] = (intake(w, { choices: [], choicesChecked: CHECKED, cards: [CARD] }, { ...options, dryRun: true }) as { cards: { id: number }[] }).cards
    const sibling = { ...CARD, name: 'two-card', task: 'Do the other.', depends: [`#${first!.id}`] }
    expect(openOf(intake(w, { choices: [], choicesChecked: CHECKED, cards: [CARD, sibling] }, { ...options, dryRun: true }))).toEqual([])
  })
})

describe('a draft states its choices', () => {
  const reasonsOf = (draft: Record<string, unknown>): string[] => {
    const parsed = parseDraft(JSON.stringify({ cards: [CARD], ...draft }))
    return parsed.kind === 'refused' ? parsed.reasons : []
  }

  it('a draft with no choices field, or an empty one with no reason, is refused', () => {
    const w = world()
    expect(intake(w, { cards: [CARD] })).toMatchObject({ status: 'refused', refusal: 'invalid', detail: [expect.stringContaining(`'choices' is missing`)] })
    for (const choicesChecked of [undefined, '', 'checked', 7])
      expect(intake(w, { choices: [], choicesChecked, cards: [CARD] })).toMatchObject({ status: 'refused', detail: [expect.stringContaining(`'choicesChecked' is a sentence`)] })
    expect([w.waits, w.events]).toEqual([[], []])
    expect(intake(w, { choices: [], choicesChecked: CHECKED, cards: [CARD] }).status).toBe('written')
  })

  it.each([
    ['no question', { options: OPEN.options }],
    ['one option', { ...OPEN, options: ['the bus port'] }],
    ['options that are no list', { ...OPEN, options: 'the bus port' }],
    ['an answer nobody gave', { ...OPEN, answer: 'the bus port' }],
    ['a giver with no answer', { ...OPEN, by: 'owner' }],
    ['an empty answer', { ...OPEN, answer: '', by: 'owner' }],
    ['an unknown key', { ...ANSWERED, when: 'today' }],
    ['no object', 'who writes the wait'],
  ])('a choice with %s is refused', (_, choice) => {
    expect(reasonsOf({ choices: [choice] })).toEqual([expect.stringContaining(`'choices' is a list of`)])
  })

  it('a listed choice needs no sentence, and a sentence given beside one is still checked', () => {
    expect(reasonsOf({ choices: [OPEN] })).toEqual([])
    expect(reasonsOf({ choices: [OPEN], choicesChecked: CHECKED })).toEqual([])
    expect(reasonsOf({ choices: [OPEN], choicesChecked: 'checked' })).toEqual([expect.stringContaining(`'choicesChecked' is a sentence`)])
  })
})

describe('--admit holds an open choice too', () => {
  it('a first admission with an unclear line or an unclear field admits nothing and asks once', () => {
    const w = world()
    const result = admit(w, { touches: 'a.ts, gone.ts' }, 'unclear: task — which of the two\n')
    const open = ['task — which of the two', expect.stringContaining(`touches — 'gone.ts' does not exist`)]
    expect(result).toMatchObject({ status: 'openChoices', open, wait: WAIT })
    expect(w.waits).toEqual([expect.stringMatching(/^The draft of #80 parked-card is not admitted .*\(1\) task — which of the two; \(2\) touches/)])
    expect(w.events).toEqual([])
    expect(printed(true, ui => printAdmit(ui, result))).toEqual({ text: expect.stringContaining('  - task — which of the two'), exit: INTAKE_EXIT.waiting })
  })

  it('a depends on a card of the archive is no open choice', () => {
    const w = world()
    expect(admit(w, { depends: '#50' }, '', { dryRun: true, cardStates: () => new Map<string, string>(), admissions: archivedIs(50) })).toMatchObject({ status: 'dryRun', card: { unclear: [] } })
  })

  it('a dry run of it opens no wait', () => {
    const w = world()
    expect(admit(w, {}, 'unclear: task — which of the two\n', { dryRun: true })).toMatchObject({ status: 'openChoices', wait: null })
    expect(w.waits).toEqual([])
  })
})

describe('size L', () => {
  it('a card of size L is refused without a whole reason and admitted with one', () => {
    const w = world()
    const draft = (whole?: string): Record<string, unknown> => ({ choices: [], choicesChecked: CHECKED, cards: [{ ...CARD, size: 'L', whole }] })
    for (const whole of [undefined, ''])
      expect(intake(w, draft(whole))).toMatchObject({ status: 'refused', detail: expect.arrayContaining([expect.stringContaining(`card 1: size L is admitted only with 'whole'`)]) })
    expect(w.events).toEqual([])
    expect(intake(w, draft(WHOLE)).status).toBe('written')
    expect(w.events[0]!.payload!.text).toContain(`whole: ${WHOLE}`)

    const parked = world()
    expect(admit(parked, { size: 'L' }, '')).toEqual({ status: 'refused', why: expect.stringContaining(`#80: size L is admitted only with 'whole'`) })
    expect(parked.events).toEqual([])
    expect(admit(parked, { size: 'L' }, `whole: ${WHOLE}\n`).status).toBe('admitted')

    const again = world()
    expect(admit(again, { size: 'M' }, '').status).toBe('admitted')
    const admissions = (): JournalledIntake => {
      const { card, text, bodySha, confirmation, source } = again.events.at(-1)!.payload as { card: string, text: string, bodySha: string, confirmation: string, source: string }
      return { card, text, bodySha, confirmation, source, ts: NOW.toISOString(), event: again.events.length }
    }
    expect(admit(again, { size: 'L' }, '', { admissions }).status).toBe('refused')
    expect(admit(again, { size: 'L' }, `whole: ${WHOLE}\n`, { admissions })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('an amend of an L card with no whole reason is refused, and one of the priority alone is not checked for it', () => {
    const w = world()
    const text = 'card: #80 parked-card [implement/runner/L/cheap/auto] · depends — · blocks —\nbranch: feat/parked-card\ntouches: a.ts\ncontinue: stop\nwho: shift\n\nDo it.\n\nWitnesses:\n- `test -f a.ts` passes\n'
    const admissions = (): RecordedIntake => ({ card: text.split('\n')[0]!.slice('card: '.length), text, bodySha: 'recorded', confirmation: 'auto', source: 'admit', ts: NOW.toISOString() })
    const amend = (flags: AmendFlags): AdmitResult => runAmend({ card: '#80', flags, admissions, dir: w.dir, dryRun: true, autoConfirm: true, parkingRoot: w.parking, contourMap: path.join(w.dir, 'none.md') }, () => NOW)
    expect(amend({ note: 'a line' })).toEqual({ status: 'refused', why: expect.stringContaining(`size L is admitted only with 'whole'`) })
    expect(amend({ priority: 'p1' }).status).toBe('dryRun')
  })
})
