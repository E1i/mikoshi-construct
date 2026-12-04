import type { OwnerWords } from '../../scripts/policy/decisions/decisions.js'
import type { CardEvent } from '../../src/card/grammar.js'
import type { AdmitResult } from '../../src/commands/intake/admit.js'
import type { RecordedIntake } from '../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_WAITING } from '../../scripts/core/events.js'
import { InMemoryDecisions } from '../../scripts/policy/decisions/decisions.js'
import { runAdmit } from '../../src/commands/intake/admit.js'

const NOW = new Date('2026-12-05T09:00:00.000Z')
const CARD = 80
const LINE = `#${CARD} clean-card [implement/runner/S/cheap/owner] · depends — · blocks —`
const ACCEPTANCE = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0; red on main'
const INVARIANT = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0'
const OWNER_PROSE = 'accept the two real launch-node tests in launch-node.test.ts as W1 for #80; the end-to-end proof becomes its own card on the bus fake'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Amend { repo: string, file: string, parking: string, admitted: string }

function bodyWith(witness: string): string {
  return `card: ${LINE}\nbranch: feat/card-${CARD}\ntouches: src/board/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n\nWitnesses:\n- ${witness}\n`
}

function amendThatLowersTheWitness(): Amend {
  const root = mkdtempSync(path.join(tmpdir(), 'downgrade-answer-acts-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'board', 'run.ts'), '')
  mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true })
  writeFileSync(path.join(repo, 'scripts', 'tests', 'a.test.ts'), '')
  const parking = path.join(root, 'parking')
  mkdirSync(parking)
  const file = path.join(parking, `${CARD}.md`)
  writeFileSync(file, bodyWith(ACCEPTANCE))
  const first = runAdmit({ file, dir: repo, dryRun: false, autoConfirm: true, parkingRoot: parking }, () => NOW)
  if (first.status !== 'admitted')
    throw new Error(`the first admit is ${first.status}`)
  const admitted = first.card.text
  writeFileSync(file, bodyWith(INVARIANT))
  return { repo, file, parking, admitted }
}

const ASKED = `разрешить понижение свидетеля #${CARD} W1`
const WAIT = 'W16590802'
const CONSENTING = new Set([OWNER_PROSE, 'да', 'Fine, W1 is the launch-node test now.', 'go ahead'])

function ownerAnswerOnADowngrade(waitId: string, asked: readonly string[], words: string): string {
  return CONSENTING.has(words) ? `${waitId}: ${asked.join('; ')} — the owner's words: ${words}` : `${waitId}: ${words} — the downgrade is not allowed, kept as asked: ${asked.join('; ')}`
}

interface Admitted { result: AdmitResult, asked: number }

function admitWith(amend: Amend, words: readonly string[], bound: Pick<OwnerWords, 'cards' | 'written'> = { cards: [CARD], written: true }): Admitted {
  const recorded: RecordedIntake = { card: LINE, bodySha: undefined, ts: NOW.toISOString(), confirmation: 'none', source: 'admit', text: amend.admitted }
  const decisions = new InMemoryDecisions(words.map((each, index): OwnerWords => ({ decisionId: index + 1, words: each, ...bound })))
  const seen: CardEvent[] = []
  const result = runAdmit({ file: amend.file, dir: amend.repo, dryRun: false, autoConfirm: true, parkingRoot: amend.parking, admissions: cardId => cardId === CARD ? recorded : null, decisions, events: event => seen.push(event) }, () => NOW)
  return { result, asked: seen.filter(event => event.type === CARD_WAITING).length }
}

describe('construct intake --admit takes the owner answer recorded on a downgrade wait as the answer to that downgrade', () => {
  it('with no owner answer the amend that lowers the witness opens a downgrade wait', () => {
    expect(admitWith(amendThatLowersTheWitness(), [])).toMatchObject({ result: { status: 'ownerWait', downgrades: [ACCEPTANCE] }, asked: 1 })
  })

  it.each([...CONSENTING])('a consenting owner answer in the owner\'s own words (%s) lets the amend through without the literal phrase', (words) => {
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [ASKED], words)]).result.status).not.toBe('ownerWait')
  })

  it.each(['нет', 'never', 'reject', 'отказ', 'против', 'no, keep the witness', 'да, но не сейчас', 'yes, but wait for #2494', 'да, только W1', 'обсудим'])('an answer that does not consent (%s) lets nothing through and is not asked again while it is in force', (words) => {
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [ASKED], words)])).toMatchObject({ result: { status: 'ownerWait' }, asked: 0 })
  })

  it('once the no is no longer in force the same downgrade is asked again', () => {
    expect(admitWith(amendThatLowersTheWitness(), []).asked).toBe(1)
  })

  it('a no to another witness does not hide this downgrade: it is asked', () => {
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [`разрешить понижение свидетеля #${CARD} W2`], 'нет')]).asked).toBe(1)
  })

  it('a yes to a wait that asked another witness does not allow this one', () => {
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [`разрешить понижение свидетеля #${CARD} W2`], OWNER_PROSE)]).result.status).toBe('ownerWait')
  })

  it('free words that only look like an answer to a wait allow nothing', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`W1: ${OWNER_PROSE}`, `${WAIT}: ${OWNER_PROSE}`, `Q12: ${OWNER_PROSE}`]).result.status).toBe('ownerWait')
  })

  it('an answer bound to another card, or not written by the owner, allows nothing', () => {
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [ASKED], OWNER_PROSE)], { cards: [CARD + 1], written: true }).result.status).toBe('ownerWait')
    expect(admitWith(amendThatLowersTheWitness(), [ownerAnswerOnADowngrade(WAIT, [ASKED], OWNER_PROSE)], { cards: [CARD], written: false }).result.status).toBe('ownerWait')
  })
})
