/* eslint-disable test/prefer-lowercase-title -- card #3652 asks each title to be the id of its mutation */
import type { AdmitOptions, AdmitResult, JournalledIntake } from '../../../src/commands/intake/admit.js'
import type { AmendFlags, AmendOptions } from '../../../src/commands/intake/amend.js'
import type { CardEventPort } from '../../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { deadOnTheBase, unreplacedFieldDowngrades, withoutRefinements, witnessDowngrades } from '../../../src/commands/intake/admit-witnesses.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { checkDraft } from '../../../src/commands/intake/check.js'
import { bodySha } from '../../../src/commands/intake/confirm.js'
import { InMemoryDecisions } from '../../policy/decisions/decisions.js'

vi.mock('../../../src/commands/intake/admit-witnesses.js', { spy: true })
vi.mock('../../../src/commands/intake/check.js', { spy: true })

const CARD = 41
const NOW = '2026-12-31T00:00:00.000Z'
const RECORDED_EVENT = 7
const SOURCE = 'src/a.ts'
const COVERING_TEST = 'tests/a.test.ts'

type EventDraft = Parameters<CardEventPort>[0]

function repository(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-3652-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['src', 'tests', 'parking'])
    mkdirSync(path.join(root, dir))
  writeFileSync(path.join(root, SOURCE), 'export const a = 1\n')
  writeFileSync(path.join(root, COVERING_TEST), 'import { a } from \'../src/a.js\'\n\nexport const b = a\n')
  return root
}

function cardLineOf(size: string): string {
  return `#${CARD} open-the-door [implement/ghosts/${size}/cheap/auto] · depends — · blocks —`
}

function cardText(size = 'S'): string {
  return parkingFileText({ card: cardLineOf(size), branch: 'feat/open-the-door', touches: [SOURCE], continue: 'auto', who: 'shift', body: 'Open the door.\n\nWitnesses:\n- `pnpm check` exits 0' })
}

function dryAdmit(options: Partial<AdmitOptions> = {}): AdmitResult {
  const dir = repository()
  return runAdmit({ file: path.join(dir, 'parking', `${CARD}.md`), body: cardText(), dir, dryRun: true, autoConfirm: true, parkingRoot: path.join(dir, 'parking'), contourMap: path.join(dir, 'no-map.md'), ...options }, () => new Date(NOW))
}

function expectNoDecisionIsReadWhenNothingIsLowered(): void {
  const decisions = new InMemoryDecisions([])
  const inForce = vi.spyOn(decisions, 'inForce')
  expect(dryAdmit({ decisions })).toMatchObject({ status: 'dryRun' })
  expect(inForce).not.toHaveBeenCalled()
}

function expectNoRefinementIsSoughtWhenNothingIsLowered(): void {
  vi.mocked(withoutRefinements).mockClear()
  expect(dryAdmit()).toMatchObject({ status: 'dryRun' })
  expect(withoutRefinements).not.toHaveBeenCalled()
}

interface Amended {
  result: AdmitResult
  written: EventDraft[]
}

function amend(flags: AmendFlags, { size = 'S', journalKeepsWrites = true, dryRun = false }: Partial<Pick<AmendOptions, 'dryRun'>> & { size?: string, journalKeepsWrites?: boolean } = {}): Amended {
  const dir = repository()
  const written: EventDraft[] = []
  const text = cardText(size)
  let latest: JournalledIntake = { card: cardLineOf(size), bodySha: bodySha(text), ts: NOW, confirmation: 'person', source: 'admit', text, event: RECORDED_EVENT }
  const events: CardEventPort = (event) => {
    written.push(event)
    if (journalKeepsWrites)
      latest = { ...latest, ...event.payload, event: RECORDED_EVENT + written.length }
    return true
  }
  const result = runAmend({ card: `#${CARD}`, flags, dir, dryRun, autoConfirm: true, parkingRoot: path.join(dir, 'parking'), contourMap: path.join(dir, 'no-map.md'), events, admissions: () => latest }, () => new Date(NOW))
  return { result, written }
}

it('M6bf95657198bf1fbea307dfe31071608124e5793cd761c53a8a4e181d2b74eb3', () => {
  const exact = 'W1: `pnpm check` · head pass · base exit:1 · acceptance'
  const loose = 'W1: `pnpm check` · head pass · base fail · acceptance'
  expect(unreplacedFieldDowngrades([exact], [exact], [loose])).toEqual([exact])
})

it('M48be3bea037206d20c949c629fd92d1c826ff5f99b053a6683f3d94ceed3e8fb', () => {
  expect(witnessDowngrades(['`pnpm check` exits 0 on base'], ['W1: `pnpm check` · head pass · base pass · invariant', '`pnpm other`'])).toEqual([])
})

it('M6d2892b725901b1bdec4f636bd90c7b081f2ebce904e9f91b7afa859eae3ad1c', () => {
  const witness = 'W1: `pnpm check` · head pass · base pass · invariant'
  expect(deadOnTheBase(witness, [{ verdict: 'red', detail: `P7: witness "${witness}" timed out on the base` }])).toBe(false)
})

it('M20175bccaae9556bc1e4d1b7569e0488ad0a91bf5eaf5e0ce661f72dc06ba58e', () => {
  const unfit = '`cat src/absent.ts` exits 0'
  const kept = '`pnpm check` red on main'
  const scope = { dir: repository(), card: { touches: [SOURCE], creates: [] }, createdAreTheChange: false }
  expect(withoutRefinements([unfit], [unfit, kept], [kept], scope)).toEqual([unfit])
})

it('M38fc339798c2bd9f8eb2c7a50f303f8877998842be8d58a093e6ae6453ef7835', () => {
  vi.mocked(checkDraft).mockClear()
  expect(dryAdmit()).toMatchObject({ status: 'dryRun' })
  expect(checkDraft).toHaveBeenCalledTimes(1)
  expect(Object.keys(vi.mocked(checkDraft).mock.calls[0]![2])).not.toContain('ownerMerges')
})

it('M3db6d28a9aed71ad8ce177127adba03ee17604cae3a03baf418d4d657bb31d9c', () => {
  const textOf = (writeRuns: boolean): string => {
    const result = dryAdmit({ writeRuns })
    return result.status === 'dryRun' ? result.card.text : result.status
  }
  expect(textOf(true)).toContain(`runs: ["${COVERING_TEST}"]`)
  expect(textOf(false)).toContain('Open the door.')
  expect(textOf(false)).not.toContain('runs: [')
})

it('Mb0b472c6bca794b85a5b1957c822033b8f22c36a24f77e8ec249116a7dfa1aff', expectNoDecisionIsReadWhenNothingIsLowered)

it('M06d66e2f24f6880d015b52270dd34bf7e2d77c2e8b38d5cea03e2ccbbb0f35e4', expectNoRefinementIsSoughtWhenNothingIsLowered)

it('M82526f86407c49d7769767592fe1227416a25a6d163902523d471544b059e34b', expectNoRefinementIsSoughtWhenNothingIsLowered)

it('Mbb8458df8e33c97110a6b315e6033c52e373a620fe461af49da9061e5666107d', expectNoDecisionIsReadWhenNothingIsLowered)

it('Me0cace04e070c5810ceaa30a9e39ba002e47d4ec100fbb6558bd057160e7a66d', expectNoDecisionIsReadWhenNothingIsLowered)

it('Me9277264cfc99c51938d7c998a205a7b0977c38b8b86946e0b6576d0e2a843ff', () => {
  expect(amend({ priority: 'p0' }, { size: 'L' }).result).toMatchObject({ status: 'admitted' })
  const { result, written } = amend({ priority: 'p0', note: 'Mind the step.' }, { size: 'L' })
  expect(result).toMatchObject({ status: 'refused' })
  expect(written).toEqual([])
})

it('M9944a1345d6b14a0a96dfa4915a1397954ccd1e9cc58767bf636bbb771c0a09a', () => {
  const { result, written } = amend({ priority: 'p0' }, { dryRun: true })
  expect(result).toMatchObject({ status: 'dryRun' })
  expect(written).toEqual([])
})

it('M6446a087f94050a78ee7236e8f147802e56eb3be0130301a6300a74f982ecc8d', () => {
  const { written } = amend({ priority: 'p0' })
  expect(written.map(({ payload }) => payload)).toMatchObject([{ confirmation: 'person' }])
})

it('Mc7af910435e43409b18f715d92132b2d6ae619c977ccd6d1e016e51a1576a30a', () => {
  expect(amend({ priority: 'p0' }, { journalKeepsWrites: false }).result).toMatchObject({ status: 'refused' })
})
