import type { CardEvent } from '../../../src/card/grammar.js'
import type { CardTreeReader } from '../../../src/card/test-runner.js'
import type { WitnessField } from '../../../src/card/witness-fields.js'
import type { AdmitResult, JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { IntakeResult, RecordedIntake } from '../../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../../scripts/core/events/events.js'
import { witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { runIntake } from '../../../src/commands/intake/index.js'

const NOW = new Date('2026-11-29T10:00:00.000Z')
const CARD = 2462
const TOUCH = 'src/a.ts'
const FILE = 'tests/a.test.ts'
const CREATED = 'tests/created.test.ts'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function testFile(...names: string[]): string {
  return `import { describe, it } from 'vitest'\n\ndescribe('the card', () => {\n${names.map(name => `  it('${name}', () => {})\n`).join('')}})\n`
}

const BASE_FILE = testFile('keeps the old')
const HEAD_FILE = testFile('keeps the old', 'makes the change')

function field(test: string, file: string = FILE, base: 'fail' | 'pass' = 'fail'): WitnessField {
  return { id: 'W1', run: `pnpm exec vitest run ${file}`, test, head: 'pass', base, proves: 'the change is made' }
}

function cardText(witness: WitnessField, creates: readonly string[] = []): string {
  return [
    `card: #${CARD} filter-selects [implement/construct/S/cheap/auto] · depends — · blocks —`,
    'branch: feat/filter-selects',
    `touches: ${[TOUCH, FILE, ...creates].join(', ')}`,
    ...(creates.length === 0 ? [] : [`creates: ${creates.join(', ')}`]),
    'continue: stop',
    'who: shift',
    '',
    'Make the change.',
    '',
    witnessFieldsLine([witness]),
    '',
  ].join('\n')
}

interface World { repo: string, parking: string, events: CardEvent[] }

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'filter-selects-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  const parking = path.join(root, 'parking')
  mkdirSync(path.join(repo, 'src'), { recursive: true })
  mkdirSync(path.join(repo, 'tests'), { recursive: true })
  mkdirSync(parking, { recursive: true })
  writeFileSync(path.join(repo, TOUCH), '')
  writeFileSync(path.join(repo, FILE), BASE_FILE)
  return { repo, parking, events: [] }
}

function headOf(files: Record<string, string>): (cardId: number) => CardTreeReader | null {
  return cardId => cardId === CARD ? file => files[file] ?? null : null
}

function admissions(w: World, before: RecordedIntake | null) {
  return (id: number): JournalledIntake | null => {
    if (id !== CARD)
      return null
    const at = w.events.map(event => event.type === CARD_ADMITTED && event.cardId === id).lastIndexOf(true)
    if (at === -1)
      return before
    const { payload, ts } = w.events[at]!
    return { card: String(payload.card), bodySha: payload.bodySha, ts, confirmation: payload.confirmation, source: payload.source, text: String(payload.text), event: at + 1 }
  }
}

function options(w: World, head: Record<string, string> | null, before: RecordedIntake | null = null) {
  return {
    dir: w.repo,
    dryRun: false,
    autoConfirm: true,
    parkingRoot: w.parking,
    events: (event: CardEvent) => w.events.push(event),
    cardStates: () => new Map([[String(CARD), 'queued']]),
    admissions: admissions(w, before),
    ...(head === null ? {} : { cardHead: headOf(head) }),
  }
}

function admit(w: World, body: string, head: Record<string, string> | null): AdmitResult {
  return runAdmit({ ...options(w, head), file: path.join(w.parking, `${CARD}.md`), body }, () => NOW)
}

function recorded(text: string): RecordedIntake {
  return { card: text.split('\n')[0]!.slice('card: '.length), bodySha: 'recorded', ts: NOW.toISOString(), confirmation: 'none', source: 'admit', text }
}

function amend(w: World, before: string, witness: WitnessField, head: Record<string, string> | null): AdmitResult {
  return runAmend({ ...options(w, head, recorded(before)), card: `#${CARD}`, flags: { witness: `W1=${JSON.stringify(witness)}` } }, () => NOW)
}

function intake(w: World, witness: WitnessField, creates: readonly string[] = []): IntakeResult {
  const card = { name: 'filter-selects', kind: 'implement', milestone: 'construct', size: 'S', decision: 'auto', who: 'shift', touches: [TOUCH, FILE, ...creates], creates, task: 'Make the change.', witnesses: [witness] }
  const taken = path.join(w.repo, 'taken.txt')
  writeFileSync(taken, '')
  return runIntake({ draft: '-', taken, parking: w.parking, parkingRoot: w.parking, contourMap: path.join(w.repo, 'no-contour-map.md'), dir: w.repo, dryRun: false, autoConfirm: true, readStdin: () => JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [card] }), events: event => w.events.push(event) })
}

function admittedEvents(w: World): number {
  return w.events.filter(event => event.type === CARD_ADMITTED).length
}

function expectRefusedNaming(result: AdmitResult, w: World, filter: string, file: string): void {
  expect(result.status).toBe('refused')
  const why = (result as { why: string }).why
  expect(why).toContain('W1')
  expect(why).toContain(`-t '${filter}' matches no test name in ${file}`)
  expect(why).toContain('use a describe or test name the file declares: \'the card\'')
  expect(admittedEvents(w)).toBe(0)
  expect(w.events).toEqual([])
}

describe('intake and amend refuse a witness filter that selects no test unless its file is in creates', () => {
  it('an --admit resolves the filter against the card head, not the base', () => {
    const w = world()
    expect(admit(w, cardText(field('makes the change')), { [FILE]: HEAD_FILE })).toMatchObject({ status: 'admitted' })

    const stale = world()
    writeFileSync(path.join(stale.repo, FILE), HEAD_FILE)
    expectRefusedNaming(admit(stale, cardText(field('makes the change')), { [FILE]: BASE_FILE }), stale, 'makes the change', FILE)
  })

  it('an --admit of a card with no head resolves the filter against the base, where a red-on-the-base witness may name a test not written yet', () => {
    const w = world()
    expectRefusedNaming(admit(w, cardText(field('makes the change', FILE, 'pass')), null), w, 'makes the change', FILE)
    expect(admit(world(), cardText(field('makes the change')), null)).toMatchObject({ status: 'admitted' })
    expect(admit(w, cardText(field('keeps the old')), null)).toMatchObject({ status: 'admitted' })
  })

  it('an --amend whose filter selects no test on the head is refused at write time, nothing admitted', () => {
    const w = world()
    const before = cardText(field('makes the change'))
    expectRefusedNaming(amend(w, before, field('makes a change nobody wrote'), { [FILE]: HEAD_FILE }), w, 'makes a change nobody wrote', FILE)
    expect(amend(w, before, { ...field('makes the change'), proves: 'the change is made, read on the head' }, { [FILE]: HEAD_FILE })).toMatchObject({ status: 'admitted' })
  })

  it('an --amend that drops a promise the head does not carry yet waits for the owner', () => {
    for (const head of [null, { [FILE]: HEAD_FILE }]) {
      const w = world()
      expect({ head, result: amend(w, cardText(field('the hard promise')), field('keeps the old'), head) }).toMatchObject({ head, result: { status: 'ownerWait' } })
      expect(admittedEvents(w)).toBe(0)
    }
  })

  it('a file the base holds and the head lacks is refused as missing from the head, not from the base', () => {
    const w = world()
    const result = admit(w, cardText(field('keeps the old')), {})
    expect(result.status).toBe('refused')
    const { why } = result as { why: string }
    expect(why).toContain(`${FILE} is not on the card's head; bring the file onto the card's branch, or name a test file the head holds`)
    expect(why).not.toContain('on the base')
    expect(w.events).toEqual([])
  })

  it('a draft whose filter selects nothing on the base is refused, nothing written or admitted', () => {
    const refused = world()
    const result = intake(refused, field('nobody wrote this', FILE, 'pass'))
    expect(result).toMatchObject({ status: 'refused', refusal: 'invalid' })
    const why = (result as { detail: string[] }).detail.join('; ')
    expect(why).toContain('W1')
    expect(why).toContain(`-t 'nobody wrote this' matches no test name in ${FILE}`)
    expect(why).toContain('use a describe or test name the file declares: \'the card\'')
    expect(refused.events).toEqual([])
    expect(readdirSync(refused.parking)).toEqual([])

    const created = world()
    expect(intake(created, field('nobody wrote this', CREATED), [CREATED])).toMatchObject({ status: 'written' })
    expect(admittedEvents(created)).toBe(1)
  })

  it('the same filter is admitted when the file its run names is in the card creates', () => {
    const heads: (Record<string, string> | null)[] = [null, {}, { [CREATED]: testFile('keeps the old') }]
    for (const head of heads) {
      const w = world()
      const admitted = admit(w, cardText(field('makes the change', CREATED), [CREATED]), head)
      expect({ head, admitted }).toMatchObject({ head, admitted: { status: 'admitted' } })
    }
    const w = world()
    const before = cardText(field('makes the change', CREATED), [CREATED])
    expect(amend(w, before, { ...field('makes the change', CREATED), proves: 'the created test makes the change' }, { [CREATED]: testFile('keeps the old') })).toMatchObject({ status: 'admitted' })
  })
})
