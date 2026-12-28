import type { CardEvent } from '../src/card/grammar.js'
import type { JournalledIntake } from '../src/commands/intake/admit.js'
import type { CardAdmissionsPort, IntakeOptions, IntakeResult } from '../src/commands/intake/index.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED } from '../scripts/core/events/events.js'
import { ADMIT_SOURCE } from '../src/card/grammar.js'
import { parseParkingFile } from '../src/card/parking.js'
import { textSha } from '../src/card/text-sha.js'
import { AMEND_SOURCE, printAdmit, runAdmit } from '../src/commands/intake/admit.js'
import { bodySha, WINDOW_SHARD_VARIABLE } from '../src/commands/intake/confirm.js'
import { INTAKE_EXIT, printIntake, runIntake } from '../src/commands/intake/index.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'

const BEFORE_THE_CUTOFF = new Date('2026-10-12T16:00:00.000Z')
const SHARD = 'shard-1'
const roots: string[] = []

beforeEach(() => {
  vi.useFakeTimers({ now: BEFORE_THE_CUTOFF, toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, repo: string, parking: string, draft: string, bus: CardEvent[] }

function world(cards: Record<string, unknown>[]): World {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-confirm-'))
  roots.push(root)
  const draft = path.join(root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards }))
  return { root, repo: repositoryOf(root, cards), parking: path.join(root, 'parking'), draft, bus: [] }
}

function repositoryOf(root: string, cards: unknown): string {
  const repo = path.join(root, 'repo')
  mkdirSync(repo, { recursive: true })
  const touches = Array.isArray(cards) ? cards.flatMap(card => (card as { touches?: string[] }).touches ?? []) : []
  for (const entry of touches) {
    const target = path.join(repo, entry.replace(/\/\*\*$/, ''))
    mkdirSync(entry.endsWith('/**') ? target : path.dirname(target), { recursive: true })
    if (!entry.endsWith('/**'))
      writeFileSync(target, '')
  }
  return repo
}

function card(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: 'gate-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['src/a.ts'], task: 'Gate the card.', witnesses: ['`pnpm run quality` is green'], ...fields }
}

function intake(w: World, options: Partial<IntakeOptions> = {}): IntakeResult {
  return runIntake({ draft: w.draft, taken: '-', parking: w.parking, dir: w.repo, dryRun: false, autoConfirm: false, readStdin: () => '12', events: event => w.bus.push(event), ...options })
}

function admitted(bus: readonly CardEvent[]): Record<string, unknown>[] {
  return bus.filter(event => event.type === CARD_ADMITTED).map(event => ({ task: String(event.cardId), ...event.payload, ts: event.ts }))
}

function admittedText(w: World, file: string): string {
  const cardId = Number(path.basename(file, '.md'))
  return String(w.bus.filter(event => event.type === CARD_ADMITTED && event.cardId === cardId).at(-1)?.payload.text)
}

function admissionsOf(bus: readonly CardEvent[]): CardAdmissionsPort {
  return (cardId) => {
    const last = bus.filter(event => event.type === CARD_ADMITTED && event.cardId === cardId).at(-1)
    if (last === undefined)
      return null
    const journalled: JournalledIntake = { card: String(last.payload.card), bodySha: last.payload.bodySha, ts: last.ts, confirmation: last.payload.confirmation, source: last.payload.source, event: bus.indexOf(last) + 1 }
    return journalled
  }
}

function printed(result: IntakeResult): { lines: string[], exit: number } {
  const lines: string[] = []
  const exit = printIntake(createUi(resolveTheme({ plain: true }), line => lines.push(line)), result)
  return { lines, exit }
}

const CORRECTION = 'number — #12 → #13 — #12 is taken by a pull request or issue listed in --taken; numbers are assigned by construct intake'

describe('intake confirmation gate', () => {
  it('without --auto-confirm a corrected card is not parked and nothing is journaled until a person confirms the list it printed', () => {
    const w = world([card({ number: 12 })])
    const held = intake(w)
    expect(held.status).toBe('awaiting')
    expect(existsSync(path.join(w.parking, '13.md'))).toBe(false)
    expect(admitted(w.bus)).toEqual([])
    const { lines, exit } = printed(held)
    expect(exit).toBe(INTAKE_EXIT.awaiting)
    expect(lines.join('\n')).toContain(`corrected: ${CORRECTION}`)
    const token = held.status === 'awaiting' ? held.token : ''
    expect(lines.at(-1)).toContain(`--confirm ${token}`)

    const confirmed = intake(w, { confirm: token })
    expect(confirmed.status).toBe('written')
    const text = admittedText(w, '13.md')
    expect(text).toContain(`corrected: ${CORRECTION}`)
    expect(text).toContain('who: shift')
    expect(admitted(w.bus)).toMatchObject([{ task: '13', confirmation: 'person', corrections: [CORRECTION] }])
  })

  describe('under a window shard', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('a correction a window confirms under a shard records window under shard and never confirmed by a person', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, SHARD)
      const w = world([card({ number: 12 })])
      const held = intake(w)
      expect(held.status).toBe('awaiting')
      const confirmed = intake(w, { confirm: held.status === 'awaiting' ? held.token : '' })
      expect(confirmed.status).toBe('written')
      expect(admitted(w.bus)).toMatchObject([{ task: '13', confirmation: `window under shard ${SHARD}`, corrections: [CORRECTION] }])
      for (const plain of [true, false]) {
        const lines: string[] = []
        printIntake(createUi(resolveTheme({ plain }), line => lines.push(line)), confirmed)
        expect(lines.join('\n')).toContain(`window under shard ${SHARD}`)
        expect(lines.join('\n')).not.toContain('confirmed by a person')
      }
    })

    it('the token gate holds a window under a shard exactly as it holds anyone else', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, SHARD)
      const w = world([card({ number: 12 })])
      expect(intake(w).status).toBe('awaiting')
      expect(intake(w, { confirm: 'not-the-token' })).toMatchObject({ status: 'awaiting', stale: true })
      expect(w.bus).toEqual([])
    })

    it('slices a window confirms under a shard record the window on every slice', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, SHARD)
      const w = world([card({ touches: ['scripts/core/queue.ts', 'scripts/core/decisions/inbox.ts'] })])
      writeFileSync(path.join(w.repo, 'scripts/core/queue.ts'), 'import { inboxOf } from \'./decisions/inbox.js\'\n')
      const held = intake(w)
      expect(intake(w, { confirm: held.status === 'awaiting' ? held.token : '' }).status).toBe('written')
      const label = `window under shard ${SHARD}`
      expect(admitted(w.bus)).toMatchObject([{ task: '13', confirmation: label }, { task: '14', confirmation: label }])
    })

    it('--auto-confirm and a card with nothing to confirm name no window, whatever the shard', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, SHARD)
      const auto = world([card({ number: 12 })])
      const accepted = intake(auto, { autoConfirm: true })
      expect(admitted(auto.bus)).toMatchObject([{ confirmation: 'auto' }])
      expect(printed(accepted).lines.join('\n')).toContain('accepted in advance by --auto-confirm')
      const clean = world([card()])
      intake(clean)
      expect(admitted(clean.bus)).toMatchObject([{ confirmation: 'none' }])
    })

    it('an empty shard variable is no shard', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, ' ')
      const w = world([card({ number: 12 })])
      const held = intake(w)
      intake(w, { confirm: held.status === 'awaiting' ? held.token : '' })
      expect(admitted(w.bus)).toMatchObject([{ confirmation: 'person' }])
    })

    it('an admit the window confirms under a shard records the window, and a repeated --admit keeps what was recorded under another shard', () => {
      vi.stubEnv(WINDOW_SHARD_VARIABLE, SHARD)
      const w = world([card()])
      mkdirSync(w.parking, { recursive: true })
      const file = path.join(w.parking, '83.md')
      writeFileSync(file, `card: #83 admit-card [implement/runner/S/cheap/owner] · depends #12 · blocks —\nbranch: feat/card-83\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
      const bus: CardEvent[] = []
      const admit = (confirm?: string) => runAdmit({ file, dir: w.repo, dryRun: false, confirm, autoConfirm: false, parkingRoot: w.parking, events: event => bus.push(event), cardStates: () => new Map([['12', 'merged']]), admissions: admissionsOf(bus) })
      const held = admit()
      expect(held.status).toBe('awaiting')
      const confirmed = admit(held.status === 'awaiting' ? held.token : '')
      expect(confirmed.status).toBe('admitted')
      const lines: string[] = []
      printAdmit(createUi(resolveTheme({ plain: true }), line => lines.push(line)), confirmed)
      expect(lines.join('\n')).toContain(`window under shard ${SHARD}`)
      expect(lines.join('\n')).not.toContain('confirmed by a person')
      expect(admitted(bus).at(-1)).toMatchObject({ confirmation: `window under shard ${SHARD}` })
      vi.stubEnv(WINDOW_SHARD_VARIABLE, 'a-later-shard')
      expect(admit().status).toBe('alreadyAdmitted')
      expect(admitted(bus).at(-1)).toMatchObject({ confirmation: `window under shard ${SHARD}` })
    })
  })

  it('confirmed slices are parked as cards with depends and no manual step', () => {
    const w = world([card({ touches: ['scripts/core/queue.ts', 'scripts/core/decisions/inbox.ts'] })])
    writeFileSync(path.join(w.repo, 'scripts/core/queue.ts'), 'import { inboxOf } from \'./decisions/inbox.js\'\n')
    const held = intake(w)
    expect(held.status).toBe('awaiting')
    expect(existsSync(w.parking)).toBe(false)
    const token = held.status === 'awaiting' ? held.token : ''
    const confirmed = intake(w, { confirm: token })
    expect(confirmed.status).toBe('written')
    const parked = confirmed.status === 'written' ? confirmed.cards : []
    expect(parked.map(entry => entry.line)).toEqual([
      '#13 gate-card-slice-1 [implement/runner/S/cheap/owner] · depends #14 · blocks —',
      '#14 gate-card-slice-2 [implement/runner/S/cheap/owner] · depends — · blocks #13',
    ])
    for (const [index, entry] of parked.entries()) {
      const text = admittedText(w, entry.file)
      expect(text).toContain(`whole: slice ${index + 1} of gate-card`)
      expect(text).toContain('who: shift')
      expect(text).toContain('- `pnpm run quality` is green')
    }
    expect(admittedText(w, '13.md')).toContain('touches: scripts/core/queue.ts\n')
    expect(admittedText(w, '14.md')).toContain('touches: scripts/core/decisions/inbox.ts\n')
    expect(admitted(w.bus)).toMatchObject([{ task: '13', confirmation: 'person' }, { task: '14', confirmation: 'person' }])
  })

  it('card A of probe 1075 passes intake into cards with depends with no manual step', () => {
    const touches = ['scripts/ladder/hash.ts', 'scripts/ladder/approval.ts', 'scripts/tests/ghosts/hash.test.ts', 'scripts/core/decisions/inbox.ts', 'scripts/core/queue.ts', 'scripts/policy/round-limit-decision.ts', 'scripts/nodes/update/update-done.ts', 'scripts/nodes/merge/merge-executor.ts', 'scripts/policy/decisions/decisions.ts', 'scripts/ci/update-branch.ts', 'scripts/tests/bus/round-limit-decision.test.ts', 'scripts/tests/bus/merge-queue.test.ts', 'scripts/nodes/answer/answerer.ts', 'scripts/nodes/answer/answer-worker.ts', 'scripts/core/lease.ts', 'scripts/tests/bus/answer-node.test.ts', 'scripts/window/watch.ts', 'scripts/window/watch-store.ts', 'scripts/tests/miko/watch.test.ts', 'scripts/construct/check-acceptance.mjs', 'templates/ai/claude/scripts/construct/check-acceptance.mjs', 'scripts/ladder/launch.ts', 'scripts/nodes/launch/launch-worker.ts', 'package.json', 'architecture/window.md', '.changeset/**']
    const witness = '`pnpm exec vitest run scripts/tests/ghosts/hash.test.ts scripts/tests/bus/round-limit-decision.test.ts scripts/tests/bus/merge-queue.test.ts scripts/tests/bus/answer-node.test.ts scripts/tests/miko/watch.test.ts` exits 0'
    const w = world([card({ name: 'owner-loop-without-relay', milestone: 'operator', size: 'M', touches, task: 'Card A owner-loop-without-relay, eight items as one task.', witnesses: [witness] })])
    writeFileSync(path.join(w.repo, 'package.json'), '{}\n')
    writeFileSync(path.join(w.repo, 'scripts/core/queue.ts'), 'import { inboxOf } from \'./decisions/inbox.js\'\n')
    const held = intake(w)
    expect(held.status).toBe('awaiting')
    const confirmed = intake(w, { confirm: held.status === 'awaiting' ? held.token : '' })
    expect(confirmed.status).toBe('written')
    const parked = confirmed.status === 'written' ? confirmed.cards : []
    expect(parked.map(entry => entry.line)).toEqual([
      '#13 owner-loop-without-relay-slice-1 [implement/operator/M/cheap/owner] · depends #14 · blocks —',
      '#14 owner-loop-without-relay-slice-2 [implement/operator/M/cheap/owner] · depends — · blocks #13',
    ])
    expect(parked.map(entry => entry.who)).toEqual(['shift', 'shift'])
    expect(parked.every(entry => entry.slices.length === 0 && entry.unclear.length === 0)).toBe(true)
    const parsed = parked.map(entry => parseParkingFile(entry.file, admittedText(w, entry.file)))
    const parkedTouches = parsed.flatMap(entry => (entry.kind === 'parked' ? entry.parked.task.touches : []))
    expect(new Set(parkedTouches)).toEqual(new Set(touches))
    expect(parsed.map(entry => entry.kind === 'parked' && entry.parked.task.touches.includes('scripts/core/queue.ts'))).toEqual([true, false])
  })

  it('a --confirm token that names another list parks nothing and prints the list this run holds', () => {
    const w = world([card({ number: 12 })])
    const result = intake(w, { confirm: 'not-the-token' })
    expect(result).toMatchObject({ status: 'awaiting', stale: true })
    expect(existsSync(w.parking)).toBe(false)
    expect(printed(result).lines[0]).toContain('--confirm names a different list of corrections')
  })

  it('with --auto-confirm a corrected card is parked at once and its corrections and the flag are recorded in the bus', () => {
    const w = world([card({ number: 12 }), card({ name: 'clean-card', task: 'Clean the card.' })])
    const result = intake(w, { autoConfirm: true })
    expect(result.status).toBe('written')
    expect(printed(result).exit).toBe(INTAKE_EXIT.written)
    expect(admittedText(w, '13.md')).toContain('who: shift')
    expect(admitted(w.bus)).toMatchObject([
      { task: '13', confirmation: 'auto', corrections: [CORRECTION] },
      { task: '14', confirmation: 'auto', corrections: [] },
    ])
  })

  it('a draft with no correction is parked without a confirmation and recorded as needing none', () => {
    const w = world([card()])
    const result = intake(w)
    expect(result.status).toBe('written')
    expect(admitted(w.bus)).toMatchObject([{ task: '13', confirmation: 'none', corrections: [] }])
  })

  it.each([['the parking root', ''], ['a lane', 'lane-4']])('a card sliced and confirmed into %s hands the bus its card.admitted with no lane, and writes no journal line and no parking file', (_where, lane) => {
    const w = world([card()])
    const bus: CardEvent[] = []
    expect(intake(w, { parking: path.join(w.parking, lane), parkingRoot: w.parking, events: event => bus.push(event) }).status).toBe('written')
    expect(bus).toMatchObject([{ type: CARD_ADMITTED, cardId: 13, payload: { card: expect.stringMatching(/^#13 gate-card /), confirmation: 'none' } }])
    expect(bus[0]!.payload).not.toHaveProperty('lane')
    expect(existsSync(w.parking)).toBe(false)
  })

  it('a bus-wired draft intake with an accepted correction says it is recorded in the bus', () => {
    const w = world([card({ number: 12 })])
    const { lines } = printed(intake(w, { autoConfirm: true, events: () => {} }))
    expect(lines.join('\n')).toContain('accepted in advance by --auto-confirm, and recorded in the bus.')
  })

  it('--dry-run neither parks nor records, whatever the corrections', () => {
    const w = world([card({ number: 12 })])
    expect(intake(w, { dryRun: true }).status).toBe('dryRun')
    expect(existsSync(w.parking)).toBe(false)
    expect(w.bus).toEqual([])
    printIntake(createUi(resolveTheme({ plain: true }), silentWriter), intake(w, { dryRun: true }))
  })

  it('an admitted card writes card.admitted to the bus and no journal line, an amend writes the amended card again, and a second --admit hands the bus only the key it already holds', () => {
    const w = world([card()])
    const lane = path.join(w.parking, 'lane-2')
    mkdirSync(lane, { recursive: true })
    const file = path.join(lane, '80.md')
    const parked = `card: #80 clean-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-80\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
    writeFileSync(file, parked)
    const bus: CardEvent[] = []
    const keepOncePerDedupeKey = (event: CardEvent) => bus.some(kept => kept.dedupeKey === event.dedupeKey) || bus.push(event)
    const admit = () => runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: keepOncePerDedupeKey, admissions: admissionsOf(bus) })
    expect(admit().status).toBe('admitted')
    const text = readFileSync(file, 'utf8')
    expect(bus).toEqual([{
      type: CARD_ADMITTED,
      cardId: 80,
      ts: expect.any(String),
      dedupeKey: expect.stringMatching(/^card\.admitted:80:/),
      payload: { card: expect.stringMatching(/^#80 clean-card /), depends: [], decision: 'owner', contour: 'cheap', confirmation: 'none', corrections: [], bodySha: bodySha(text), text, textSha: textSha(text), source: ADMIT_SOURCE },
    }])
    expect(admit().status).toBe('alreadyAdmitted')
    writeFileSync(file, parked.replace('Do the thing.', 'Do the other thing.'))
    expect(admit()).toMatchObject({ status: 'admitted', source: AMEND_SOURCE })
    expect(bus).toHaveLength(2)
    expect(bus[1]!.payload).not.toHaveProperty('lane')
    expect(bus[1]).toMatchObject({ type: CARD_ADMITTED, cardId: 80, payload: { bodySha: bodySha(readFileSync(file, 'utf8')), source: AMEND_SOURCE } })
    expect(admit().status).toBe('alreadyAdmitted')
    expect(bus).toHaveLength(2)
    expect(admitted(bus)).toMatchObject([{ source: ADMIT_SOURCE }, { source: AMEND_SOURCE }])
  })

  it('a card admitted at the parking root hands the bus card.admitted with no lane', () => {
    const w = world([card()])
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '81.md')
    writeFileSync(file, `card: #81 root-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-81\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    const bus: CardEvent[] = []
    expect(runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: event => bus.push(event) }).status).toBe('admitted')
    expect(bus).toMatchObject([{ type: CARD_ADMITTED, cardId: 81, payload: { card: expect.stringMatching(/^#81 root-card /) } }])
    expect(bus[0]!.payload).not.toHaveProperty('lane')
    expect(admitted(bus)).toMatchObject([{ task: '81', source: ADMIT_SOURCE }])
  })

  it.each([['notes', 'a parking subdirectory that is no lane'], ['../elsewhere', 'a directory outside the parking tree'], ['lane-2/inner', 'a directory below a lane'], ['../lane-2', 'a lane-named directory outside the parking tree'], ['lane-2/lane-3', 'a lane-named directory below a lane']])('a card admitted from %s (%s) hands the bus card.admitted with no lane', (relative) => {
    const w = world([card()])
    const dir = path.resolve(w.parking, relative)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, '82.md')
    writeFileSync(file, `card: #82 stray-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-82\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    const bus: CardEvent[] = []
    expect(runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: event => bus.push(event) }).status).toBe('admitted')
    expect(bus).toMatchObject([{ type: CARD_ADMITTED, cardId: 82 }])
    expect(bus[0]!.payload).not.toHaveProperty('lane')
    expect(admitted(bus)).toMatchObject([{ task: '82', source: ADMIT_SOURCE }])
  })
})
