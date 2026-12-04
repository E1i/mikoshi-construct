import type { OwnerWords } from '../../scripts/policy/decisions/decisions.js'
import type { AdmitResult } from '../../src/commands/intake/admit.js'
import type { RecordedIntake } from '../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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

function admitWith(amend: Amend, words: readonly string[], bound: Pick<OwnerWords, 'cards' | 'written'> = { cards: [CARD], written: true }): AdmitResult {
  const recorded: RecordedIntake = { card: LINE, bodySha: undefined, ts: NOW.toISOString(), confirmation: 'none', source: 'admit', text: amend.admitted }
  const decisions = new InMemoryDecisions(words.map((each, index): OwnerWords => ({ decisionId: index + 1, words: each, ...bound })))
  return runAdmit({ file: amend.file, dir: amend.repo, dryRun: true, autoConfirm: true, parkingRoot: amend.parking, admissions: cardId => cardId === CARD ? recorded : null, decisions }, () => NOW)
}

describe('construct intake --admit takes the owner answer on a downgrade wait as the allowance', () => {
  it('with no owner answer the amend that lowers the witness waits for the owner', () => {
    expect(admitWith(amendThatLowersTheWitness(), [])).toMatchObject({ status: 'ownerWait', downgrades: [ACCEPTANCE] })
  })

  it.each([OWNER_PROSE, 'да', 'fine, W1 is the launch-node test now'])('an owner answer bound to a downgrade wait in any words (%s) lets the amend through', (words) => {
    expect(admitWith(amendThatLowersTheWitness(), [`W16590802: ${words}`]).status).toBe('dryRun')
  })

  it('the answer carries the [owner] mark the decision file writes', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`[owner] W16590802: ${OWNER_PROSE}`]).status).toBe('dryRun')
  })

  it.each(['нет', 'no, keep the witness', 'да, но не сейчас', 'yes, but wait for #2494', 'да, только W1'])('an answer that refuses or holds the downgrade (%s) lets nothing through', (words) => {
    expect(admitWith(amendThatLowersTheWitness(), [`W16590802: ${words}`]).status).toBe('ownerWait')
  })

  it('the same words on a wait that is not a downgrade wait let nothing through', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`Q12: ${OWNER_PROSE}`, OWNER_PROSE]).status).toBe('ownerWait')
  })

  it('an answer of the owner bound to another card lets nothing through', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`W16590802: ${OWNER_PROSE}`], { cards: [CARD + 1], written: true }).status).toBe('ownerWait')
  })

  it('words the window wrote, not the owner, let nothing through', () => {
    expect(admitWith(amendThatLowersTheWitness(), [`W16590802: ${OWNER_PROSE}`], { cards: [CARD], written: false }).status).toBe('ownerWait')
  })
})
