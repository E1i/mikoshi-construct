import type { CardEvent } from '../../src/card/grammar.js'
import type { IntakeOptions, IntakeResult } from '../../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../scripts/core/events.js'
import { BusFake } from '../../scripts/tests/bus/bus-fake.js'
import { parentsFromCardLines } from '../../src/card/grammar.js'
import { runIntake } from '../../src/commands/intake/index.js'

const TAKEN_THROUGH = '12'
const PARENT = 13
const INTAKE_ACTOR = 'worker:intake:test'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { repo: string, parking: string, draft: string, bus: BusFake }

function admit(bus: BusFake, event: CardEvent): void {
  bus.append({ ts: event.ts, type: event.type, actor: INTAKE_ACTOR, cardId: event.cardId, pr: null, head: null, dedupeKey: event.dedupeKey, payload: event.payload, legacy: false })
}

function world(touches: readonly string[], fields: Record<string, unknown> = {}): World {
  const root = mkdtempSync(path.join(tmpdir(), 'slice-parent-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const entry of touches) {
    mkdirSync(path.dirname(path.join(repo, entry)), { recursive: true })
    writeFileSync(path.join(repo, entry), '')
  }
  const draft = path.join(root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ cards: [{ name: 'cut-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches, task: 'Cut the card.', witnesses: ['`pnpm run quality` is green'], ...fields }] }))
  return { repo, parking: path.join(root, 'parking'), draft, bus: new BusFake() }
}

function intake(w: World, options: Partial<IntakeOptions> = {}): IntakeResult {
  return runIntake({ draft: w.draft, taken: '-', parking: w.parking, dir: w.repo, dryRun: false, autoConfirm: false, readStdin: () => TAKEN_THROUGH, events: event => admit(w.bus, event), ...options })
}

function parentsAdmitted(bus: BusFake): [number | null, unknown][] {
  return bus.all([CARD_ADMITTED]).map(row => [row.card_id, row.data?.parent ?? null])
}

function heldCardLines(bus: BusFake, except: number): { card: number, line: string }[] {
  return [...bus.perCard({ types: [CARD_ADMITTED] })]
    .filter(([card]) => card !== except)
    .map(([card, admissions]) => ({ card, line: String(admissions.at(-1)!.data!.card) }))
}

function slice(id: number, line: string): CardEvent {
  return { type: CARD_ADMITTED, cardId: id, ts: '2026-11-17T09:00:00.000Z', dedupeKey: `${CARD_ADMITTED}:${id}`, payload: { card: line } }
}

describe('the Shredder writes the parent on each slice it cuts', () => {
  it('cutting a card into two slices writes the parent number and k of n on both slices\' card.admitted', () => {
    const w = world(['scripts/core/queue.ts', 'scripts/core/inbox.ts'])
    writeFileSync(path.join(w.repo, 'scripts/core/queue.ts'), 'import { inboxOf } from \'./inbox.js\'\n')
    const held = intake(w)
    expect(held.status).toBe('awaiting')
    const confirmed = intake(w, { confirm: held.status === 'awaiting' ? held.token : '' })
    expect(confirmed.status).toBe('written')
    expect(parentsAdmitted(w.bus)).toEqual([
      [13, { card: PARENT, part: 1, of: 2 }],
      [14, { card: PARENT, part: 2, of: 2 }],
    ])
  })

  it('derives a slice\'s parent from the card lines: a stub named after the base, else the lowest sibling', () => {
    const lines = [
      { card: 50, line: '#50 stub-card [implement/runner/S/cheap/owner]' },
      { card: 51, line: '#51 stub-card-slice-1 [implement/runner/S/cheap/owner]' },
      { card: 61, line: '#61 bare-slice-2 [implement/runner/S/cheap/owner]' },
      { card: 63, line: '#63 bare-slice-3 [implement/runner/S/cheap/owner]' },
    ]
    expect(parentsFromCardLines(lines, lines)).toEqual({
      cards: { 51: { card: 50, part: 1, of: 1 }, 61: { card: 61, part: 2, of: 3 }, 63: { card: 61, part: 3, of: 3 } },
      unread: [],
    })
  })

  it('a slice name two cards share is read two ways and gets no parent', () => {
    const lines = [
      { card: 90, line: '#90 twice-slice-1 [implement/runner/S/cheap/owner]' },
      { card: 91, line: '#91 twice-slice-1 [implement/runner/S/cheap/owner]' },
    ]
    expect(parentsFromCardLines([lines[1]!], lines)).toEqual({ cards: {}, unread: [91] })
  })

  it('a slice whose name and part a card the bus holds already carries is read two ways and gets no parent', () => {
    const bus = new BusFake()
    admit(bus, slice(90, '#90 twice-slice-1 [implement/runner/S/cheap/owner]'))
    const own = { card: 91, line: '#91 twice-slice-1 [implement/runner/S/cheap/owner]' }
    expect(parentsFromCardLines([own], [...heldCardLines(bus, own.card), own])).toEqual({ cards: {}, unread: [91] })
  })

  it('a slice the bus already holds is read against its siblings only, not against its own earlier line', () => {
    const bus = new BusFake()
    const line = (id: number, part: number): string => `#${id} again-slice-${part} [implement/runner/S/cheap/owner]`
    admit(bus, slice(90, line(90, 1)))
    admit(bus, slice(91, line(91, 2)))
    const own = { card: 91, line: line(91, 2) }
    expect(parentsFromCardLines([own], [...heldCardLines(bus, own.card), own]).cards).toEqual({ 91: { card: 90, part: 2, of: 2 } })
  })

  it('a card admitted whole carries no parent', () => {
    const w = world(['src/a.ts'])
    expect(intake(w, { autoConfirm: true }).status).toBe('written')
    expect(parentsAdmitted(w.bus)).toEqual([[13, null]])
  })
})
