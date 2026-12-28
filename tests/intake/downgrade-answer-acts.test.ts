import type { DecisionsPort, OwnerWords } from '../../scripts/policy/decisions/decisions.js'
import type { CardEvent } from '../../src/card/grammar.js'
import type { AdmitResult } from '../../src/commands/intake/admit.js'
import type { RecordedIntake } from '../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_WAITING } from '../../scripts/core/events/events.js'
import { decisionsOfProjection, InMemoryDecisions, WRITER_MARKER } from '../../scripts/policy/decisions/decisions.js'
import { runAdmit } from '../../src/commands/intake/admit.js'
import { keptAsAsked } from '../../src/commands/intake/downgrade-answer.js'

const NOW = new Date('2026-12-05T09:00:00.000Z')
const CARD = 80
const LINE = `#${CARD} clean-card [implement/runner/S/cheap/owner] · depends — · blocks —`
const ACCEPTANCE = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0; red on main'
const INVARIANT = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Amend { repo: string, file: string, parking: string, admitted: string }

const SECOND_ACCEPTANCE = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the other change\'` exits 0; red on main'
const SECOND_INVARIANT = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the other change\'` exits 0'

function bodyWith(...witnesses: string[]): string {
  return `card: ${LINE}\nbranch: feat/card-${CARD}\ntouches: src/board/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n\nWitnesses:\n${witnesses.map(witness => `- ${witness}\n`).join('')}`
}

function amendThatLowersTheWitness(admittedWith: readonly string[] = [ACCEPTANCE], amendedTo: readonly string[] = [INVARIANT]): Amend {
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
  writeFileSync(file, bodyWith(...admittedWith))
  const first = runAdmit({ file, dir: repo, dryRun: false, autoConfirm: true, parkingRoot: parking }, () => NOW)
  if (first.status !== 'admitted')
    throw new Error(`the first admit is ${first.status}`)
  const admitted = first.card.text
  writeFileSync(file, bodyWith(...amendedTo))
  return { repo, file, parking, admitted }
}

const ASKED = `разрешить понижение свидетеля #${CARD} W1`
const ASKED_SECOND = `разрешить понижение свидетеля #${CARD} W2`
const WAIT = 'W16590802'
const ALLOWED = `${WAIT}: ${ASKED}`
const KEPT = `${WAIT}: ${keptAsAsked(ASKED)}`
const ALLOWED_IN_WORDS = `${WAIT}: ${ASKED} — the owner's words: да, можно`
const KEPT_IN_WORDS = `${WAIT}: нет — the downgrade is not allowed, kept as asked: ${ASKED}`
const BOTH_KEPT_IN_WORDS = `${KEPT_IN_WORDS}; ${ASKED_SECOND}`
const PARTLY_IN_WORDS = `${WAIT}: ${ASKED} — the owner's words: take W1 of #${CARD} — the downgrade is not allowed, kept as asked: ${ASKED_SECOND}`

interface Admitted { result: AdmitResult, asked: number }

function admitWith(amend: Amend, words: readonly string[], bound: Pick<OwnerWords, 'cards' | 'written'> = { cards: [CARD], written: true }, decisions: DecisionsPort = new InMemoryDecisions(words.map((each, index): OwnerWords => ({ decisionId: index + 1, words: each, ...bound })))): Admitted {
  const recorded: RecordedIntake = { card: LINE, bodySha: undefined, ts: NOW.toISOString(), confirmation: 'none', source: 'admit', text: amend.admitted }
  const seen: CardEvent[] = []
  const result = runAdmit({ file: amend.file, dir: amend.repo, dryRun: false, autoConfirm: true, parkingRoot: amend.parking, admissions: cardId => cardId === CARD ? recorded : null, decisions, events: event => seen.push(event) }, () => NOW)
  return { result, asked: seen.filter(event => event.type === CARD_WAITING).length }
}

describe('construct intake --admit takes the owner answer recorded on a downgrade wait as the answer to that downgrade', () => {
  it('with no owner answer the amend that lowers the witness opens a downgrade wait', () => {
    expect(admitWith(amendThatLowersTheWitness(), [])).toMatchObject({ result: { status: 'ownerWait', downgrades: [ACCEPTANCE] }, asked: 1 })
  })

  it.each([['by the option', ALLOWED], ['in words, before the options', ALLOWED_IN_WORDS]])('an allowance recorded %s lets the amend through', (_, words) => {
    expect(admitWith(amendThatLowersTheWitness(), [words]).result.status).not.toBe('ownerWait')
  })

  it.each([
    ['by the option', KEPT],
    ['in words, before the options', KEPT_IN_WORDS],
    ['in words for two witnesses', BOTH_KEPT_IN_WORDS],
  ])('a keep recorded %s lets nothing through and is not asked again while it is in force', (_, words) => {
    expect(admitWith(amendThatLowersTheWitness(), [words])).toMatchObject({ result: { status: 'ownerWait' }, asked: 0 })
  })

  it.each([['past its term', ' · until 2026-12-01T00:00Z'], ['superseded', ' · superseded-by D-2']])('once the keep is no longer in force (%s) the same downgrade is asked again', (_, retired) => {
    const decisions = `- D-1 · 2026-11-30 — [owner] ${KEPT} · card #${CARD}${retired} · ${WRITER_MARKER}\n`
    expect(admitWith(amendThatLowersTheWitness(), [], undefined, decisionsOfProjection(decisions, NOW)).asked).toBe(1)
    expect(admitWith(amendThatLowersTheWitness(), [], undefined, decisionsOfProjection(decisions.replace(retired, ''), NOW)).asked).toBe(0)
  })

  it('an old answer that allowed W1 and kept W2 lets W1 through and not an amend that lowers W2', () => {
    const lowersW2 = amendThatLowersTheWitness([ACCEPTANCE, SECOND_ACCEPTANCE], [ACCEPTANCE, SECOND_INVARIANT])
    expect(admitWith(amendThatLowersTheWitness(), [PARTLY_IN_WORDS]).result.status).not.toBe('ownerWait')
    expect(admitWith(lowersW2, []).result).toMatchObject({ status: 'ownerWait', downgrades: [SECOND_ACCEPTANCE] })
    expect(admitWith(lowersW2, [PARTLY_IN_WORDS])).toMatchObject({ result: { status: 'ownerWait' }, asked: 0 })
  })

  it.each([ASKED_SECOND, `${ASKED}2`])('a keep of another witness (%s) does not hide this downgrade: it is asked', (other) => {
    expect(admitWith(amendThatLowersTheWitness(), [`${WAIT}: ${keptAsAsked(other)}`]).asked).toBe(1)
  })

  it('an allowance of another witness does not allow this one', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`${WAIT}: ${ASKED_SECOND}`]).result.status).toBe('ownerWait')
  })

  it.each(['да', 'yes, allow it', `take W1 of #${CARD}`])('free words on a wait (%s) allow nothing and keep nothing', (words) => {
    expect(admitWith(amendThatLowersTheWitness(), [`W1: ${words}`, `${WAIT}: ${words}`, `Q12: ${words}`])).toMatchObject({ result: { status: 'ownerWait' }, asked: 1 })
  })

  it.each([
    ['bound to another card', { cards: [CARD + 1], written: true }],
    ['not written by the owner', { cards: [CARD], written: false }],
  ])('an answer %s allows nothing and keeps nothing', (_, bound) => {
    expect(admitWith(amendThatLowersTheWitness(), [ALLOWED], bound).result.status).toBe('ownerWait')
    expect(admitWith(amendThatLowersTheWitness(), [KEPT], bound).asked).toBe(1)
  })
})
