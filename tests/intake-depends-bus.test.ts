import type { BusCardStates } from '../src/card/closed.js'
import type { CardEvent } from '../src/card/grammar.js'
import type { CardAdmissionsPort, IntakeResult } from '../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runIntake } from '../src/commands/intake/index.js'

const TASK = 'The intake should know a card the bus holds when it checks a depends.'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Drafted { name: string, depends: string[] }
interface DraftRun { result: IntakeResult, admitted: CardEvent[] }

function draftRun(drafted: Drafted[], cards: BusCardStates | undefined, { dryRun = false, archived = [] }: { dryRun?: boolean, archived?: number[] } = {}): DraftRun {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-depends-bus-'))
  roots.push(root)
  const parking = path.join(root, 'parking')
  mkdirSync(parking)
  const draft = path.join(root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ cards: drafted.map(({ name, depends }) => ({ name, kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', touches: [`src/${name}.ts`], creates: [`src/${name}.ts`], task: `${TASK} ${name}.`, witnesses: ['`pnpm run quality` is green'], depends })) }))
  const admitted: CardEvent[] = []
  const admissions: CardAdmissionsPort = Object.assign(() => null, { everAdmitted: () => archived.map(id => ({ id, card: `#${id} archived-card [implement/runner/S/cheap/owner] · depends — · blocks —`, text: '', archived: 'merged' })) })
  const result = runIntake({ draft, parking, dir: root, dryRun, autoConfirm: true, readStdin: () => '1', taken: '-', events: event => admitted.push(event), admissions, ...(cards === undefined ? {} : { cardStates: () => cards }) })
  return { result, admitted }
}

function unclearFieldsOfDraft(cards: BusCardStates | undefined, depends: string[]): string[] {
  const { result } = draftRun([{ name: 'depends-card', depends }], cards, { dryRun: true })
  if (result.status !== 'dryRun')
    throw new Error(`expected a dry run, got ${JSON.stringify(result)}`)
  return result.cards[0]!.unclear.map(entry => entry.field)
}

describe('intake --draft knows the cards the bus holds, as --admit does', () => {
  it('a draft card depending on a card the bus holds is not marked unclear', () => {
    for (const state of ['running', 'review'])
      expect(unclearFieldsOfDraft(new Map([['77', state]]), ['#77'])).not.toContain('depends')
  })

  it('a draft card depending on an unknown card stays unclear when no bus is wired', () => {
    expect(unclearFieldsOfDraft(undefined, ['#88'])).toContain('depends')
  })

  it('a draft whose depends names a card the bus does not hold is refused and nothing is admitted', () => {
    const { result, admitted } = draftRun([{ name: 'depends-card', depends: ['#77', '#88'] }], new Map([['77', 'running']]))
    const said = JSON.stringify(result)
    expect(result.status).toBe('refused')
    expect(said).toContain('"invalid"')
    expect(said).toContain('depends-card depends on #88, which the bus holds no card for')
    expect(said).not.toContain('#77')
    expect(admitted).toEqual([])
  })

  it('a depends on another card of the same draft is admitted', () => {
    const { result, admitted } = draftRun([{ name: 'first-card', depends: [] }, { name: 'second-card', depends: ['#78'] }], new Map([['77', 'running']]))
    expect(result.status).toBe('written')
    expect(JSON.stringify(admitted)).toContain('#79 second-card [implement/runner/S/cheap/owner] · depends #78')
  })

  it('a draft card depending on its own number is not taken for another card of the draft', () => {
    const { result, admitted } = draftRun([{ name: 'first-card', depends: ['#78'] }], new Map([['77', 'running']]))
    expect(result.status).toBe('refused')
    expect(JSON.stringify(result)).toContain('first-card depends on #78, which the bus holds no card for')
    expect(admitted).toEqual([])
  })

  it('a depends on a card the archive took out of the bus states is admitted', () => {
    const { result, admitted } = draftRun([{ name: 'depends-card', depends: ['#5'] }], new Map([['77', 'running']]), { archived: [5] })
    expect(result.status).toBe('written')
    expect(JSON.stringify(admitted)).toContain('depends-card [implement/runner/S/cheap/owner] · depends #5')
  })
})
