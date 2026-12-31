/* eslint-disable test/prefer-lowercase-title -- card #3649 asks each title to be the id of its mutation */
import type { Card } from '../../../src/card/grammar.js'
import type { CheckedCard } from '../../../src/commands/intake/check.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { IntakeRepository } from '../../intake/bus-intake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { parseCard } from '../../../src/card/grammar.js'
import { admittedLine, admittedText, blocksTail, withRunsLine } from '../../../src/commands/intake/admit-text.js'
import { witnessDowngrades } from '../../../src/commands/intake/admit-witnesses.js'
import { CARD_ADMITTED, NUMBERS_FOREIGN, PLAN_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { busLadderRun, BusWeightsRecompute } from '../../intake/intake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { INTAKE_ON_THE_FAKE } from '../bus/intake-on-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { repositoryOf } = INTAKE_ON_THE_FAKE
const NOW = '2026-12-31T00:00:00.000Z'
const ACTOR = 'worker:intake:s1'
const CARD = 41
const LATEST_ON_GITHUB = 500
const CARD_HEADER = 'card: '
const LINE = `#${CARD} open-the-door [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const LINE_WITHOUT_COMMAS = `#${CARD} open-the-door [implement/ghosts/S/cheap/auto] · depends #7 #8 · blocks —`

function fakeBus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-3649-'))
  const db = openBus(path.join(root, 'bus.db'))
  onTestFinished(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  return db
}

function record(db: DatabaseSync, event: Pick<BusEventDraft, 'type' | 'payload'> & Partial<BusEventDraft>): void {
  appendEvent(db, { ts: NOW, actor: ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${event.type}:${JSON.stringify(event.payload)}`, legacy: false, ...event })
}

function expectTheLegacyAdmissionCounts(): void {
  const db = fakeBus()
  record(db, { type: CARD_ADMITTED, cardId: CARD, payload: { card: LINE }, legacy: true })
  expect(repositoryOf(db).hasAnAdmission(CARD)).toBe(true)
}

function recomputeOn(intake: IntakeRepository): BusWeightsRecompute {
  return new BusWeightsRecompute({
    intake,
    gitHub: () => ({ status: 200, headers: {}, body: [{ number: LATEST_ON_GITHUB }] }),
    hand: () => {},
    clock: () => new Date(NOW),
  })
}

function cardOf(line: string): Card {
  const parsed = parseCard(line)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  return parsed.card
}

function checkedAs(fields: Partial<CheckedCard>): CheckedCard {
  return { name: 'open-the-door', kind: 'implement', milestone: 'ghosts', size: 'S', decision: 'auto', touches: ['src/new.ts'], depends: [], blocks: [], creates: [], task: '', witnesses: [], unclear: [], corrections: [], covering: [], ...fields }
}

it('M0bb24a3059a535985cecba0b2f0829ea9fdf08d357ef1982eb107b175d423e50', expectTheLegacyAdmissionCounts)

it('Me6c082364f117765621b965005a0e63950fc2a9643ec59154970c851be119058', expectTheLegacyAdmissionCounts)

it('M9ab1ac68cc4c4a438d416ac1d8793c8cc6ab6a954cc4df91cbe63b256650fb50', () => {
  const db = fakeBus()
  record(db, { type: NUMBERS_FOREIGN, payload: { ids: [90, 91] } })
  record(db, { type: NUMBERS_FOREIGN, payload: { ids: 'unlisted' } })
  expect([...repositoryOf(db).foreignNumbers()]).toEqual([90, 91])
})

it('M4be841de873f32d29a4063132ebb7e538a9c5f06ac2fe0b5a887792ca520d473', () => {
  const db = fakeBus()
  record(db, { type: PLAN_OPENED, payload: { id: 'factory-0.53.0' } })
  record(db, { type: PLAN_OPENED, payload: { id: 'factory-0.54.0' } })
  expect(repositoryOf(db).planOpened('factory-0.54.0')).toBe(true)
})

it('M9196fa468930f1d2ad57a59d0c7c9bb6beb8acd17eaec23eac8d99f11c687f95', () => {
  const recompute = recomputeOn(repositoryOf(fakeBus()))
  recompute.unread(1, 'the artifact is gone')
  expect([recompute.decided(1), recompute.decided(2)]).toEqual([true, false])
})

it('M38a9dda7006c1035152abcbd826dcc188670e4d74857fe72e7619a8f8932c079', () => {
  const db = fakeBus()
  const foreign = LATEST_ON_GITHUB + 2
  record(db, { type: CARD_ADMITTED, cardId: foreign, payload: { card: LINE } })
  record(db, { type: NUMBERS_FOREIGN, payload: { ids: [foreign] } })
  const figures = { run: 1, head: 'c'.repeat(40), drifted: 1, driftedSeconds: 40, longestShardSeconds: 100, share: 0.4, unweighted: 0, measured: 1 }
  expect(recomputeOn(repositoryOf(db)).admit(figures, '{}')).toBe(LATEST_ON_GITHUB + 1)
})

it('M466fd444f0cd5bd10d2372035405f8f3e0009fd2f81f610f5e8e71bcd2354722', () => {
  const calls: string[] = []
  const run = busLadderRun(() => ({
    append: () => calls.push('append') > 0,
    inTransaction: work => work(),
    close: () => {
      calls.push('close')
    },
  }))
  run('bus.db', { ts: NOW, actor: ACTOR, cardId: CARD, dedupeKey: 'run', payload: '{}' })
  expect(calls).toEqual(['append', 'close'])
})

it('Ma7869f793d3a04027f7638f4b49f75dd46861ac720a872353b5285db6da64f91', () => {
  expect(blocksTail(`${LINE} · after the release`)).toBe(' · after the release')
})

it('Mc3bd33ef1f6bc5b027f923223a948ec1e1c725d71d59bb00649d4979b1ab2371', () => {
  expect(withRunsLine('Open the door.\nWitnesses: \n- a', ['pnpm test'])).toBe('Open the door.\nruns: ["pnpm test"]\nWitnesses: \n- a')
})

it('Md30ba3a733a22fe0ae903e08d93143cc395d22c80204cddecdcdce3e9734a8f1', () => {
  expect(admittedLine(cardOf(LINE_WITHOUT_COMMAS), checkedAs({ depends: ['#7', '#8'] }))).toBe(LINE_WITHOUT_COMMAS)
})

it('M295238c21af19b770c4d10aff1d719a55988b781555bb8cf5c6ce7abb82b9128', () => {
  const text = `${CARD_HEADER}old\ntouches: src/old.ts\n  \ntouches: in the body\n\nOpen the door.\n`
  expect(admittedText(text, CARD_HEADER, LINE, checkedAs({}))).toBe(`${CARD_HEADER}${LINE}\ntouches: src/new.ts\n  \ntouches: in the body\n\nOpen the door.\n`)
})

it('M8eacaa16b23775c952e0c83877b6dc233ea8a1753f778e68fcbf73ebb1ec14e6', () => {
  expect(admittedText('old\n\nOpen the door.\n', '', LINE, checkedAs({}))).toBe(`${LINE}\n\nOpen the door.\n`)
})

it('Mcc084ac41db858603bc90bf347de95410803ccad52ce29112427f79b6e00063b', () => {
  expect(witnessDowngrades(['`pnpm test`'], ['red on main `pnpm test`'])).toEqual([])
})
