import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { cardsWithAState } from '../../core/card-readings.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED } from '../../core/events.js'
import { MachineSessions } from '../../core/machine-sessions.js'
import { reduce } from '../../core/reducer.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { launchableCard, launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busProjections } from '../../supervisor/composition.js'

const TS = '2026-12-06T08:00:00.000Z'
const LANES = 3
const MACHINE_CORES = 16
const CARD = 2326
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  dbs.splice(0).forEach(db => db.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const CARD_TEXT = `card: #${CARD} probe-${CARD} [probe/construct/S/cheap/auto] · depends — · blocks —\nbranch: probe/card-${CARD}\ntouches: scripts/a.ts\npriority: p2\ncontinue: stop\nwho: shift\n\nProbe it.\n`

type Step = { admit: string | undefined } | { record: typeof CARD_STARTED | typeof CARD_DROPPED | typeof CARD_ANSWERED } | { stop: string }

class Bench {
  readonly root = mkdtempSync(path.join(tmpdir(), 'card-state-one-reader-'))
  readonly db: DatabaseSync = openBus(path.join(this.root, 'bus.db'))
  private written = 0

  constructor() {
    roots.push(this.root)
    dbs.push(this.db)
  }

  run(steps: readonly Step[]): this {
    for (const step of steps)
      this.step(step)
    return this
  }

  projected(): string | null {
    return cardsWithAState(this.db).get(CARD) ?? null
  }

  launchCounts(): boolean {
    const candidate = launchCandidates(this.db, () => false, () => Date.parse(TS), () => {}, [], () => LANES, new MachineSessions(path.join(this.root, 'machine'), () => false, MACHINE_CORES)).some(each => each.cardId === CARD)
    return candidate && launchableCard(this.db, CARD) !== null
  }

  private step(step: Step): void {
    this.written += 1
    if ('admit' in step)
      busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: CARD, ts: TS, dedupeKey: `admit-${CARD}-${this.written}`, payload: { card: CARD_TEXT.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text: CARD_TEXT, textSha: textSha(CARD_TEXT), ...(step.admit === undefined ? {} : { source: step.admit }) } })
    else
      appendEvent(this.db, { ts: TS, type: 'stop' in step ? CARD_STOPPED : step.record, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `step:${CARD}:${this.written}`, payload: 'stop' in step ? { reason: step.stop, detail: 'which lane' } : {}, legacy: false })
    reduce(this.db, 'pending', busProjections())
  }
}

const FRESH = { admit: undefined }
const AMEND = { admit: 'amend' }

const LIVES: Record<string, { steps: Step[], projected: string | null }> = {
  'admitted': { steps: [FRESH], projected: 'queued' },
  'answered after an owner question': { steps: [FRESH, { record: CARD_STARTED }, { stop: 'question.owner' }, { record: CARD_ANSWERED }], projected: 'queued' },
  'answered after an agent question': { steps: [FRESH, { record: CARD_STARTED }, { stop: 'question.agent' }, { record: CARD_ANSWERED }], projected: 'queued' },
  'amended after a drop': { steps: [FRESH, { record: CARD_DROPPED }, AMEND], projected: 'dropped' },
  'admitted again after a drop': { steps: [FRESH, { record: CARD_DROPPED }, FRESH], projected: 'queued' },
  'amended after a stop': { steps: [FRESH, { record: CARD_STARTED }, { stop: 'question.owner' }, AMEND], projected: 'queued' },
  'started': { steps: [FRESH, { record: CARD_STARTED }], projected: 'running' },
  'stopped on a question': { steps: [FRESH, { record: CARD_STARTED }, { stop: 'question.owner' }], projected: 'stopped' },
}

describe('the cards projection and the launch policy read one card state', () => {
  it.each(Object.entries(LIVES))('a card %s: the projection and launch agree on queued', (_name, life) => {
    const bench = new Bench().run(life.steps)

    expect(bench.projected()).toBe(life.projected)
    expect(bench.launchCounts()).toBe(life.projected === 'queued')
  })

  it('a card the cards projection shows queued is one the launch policy counts queued', () => {
    const queuedLives = Object.values(LIVES).map(life => new Bench().run(life.steps)).filter(bench => bench.projected() === 'queued')

    expect(queuedLives.length).toBeGreaterThan(1)
    expect(queuedLives.map(bench => bench.launchCounts())).toEqual(queuedLives.map(() => true))
  })

  it('a requeued card that starts again leaves the queue on its start, before the projection folds it', () => {
    const bench = new Bench().run(LIVES['answered after an owner question']!.steps)
    appendEvent(bench.db, { ts: TS, type: CARD_STARTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `step:${CARD}:unreduced`, payload: {}, legacy: false })

    expect(bench.projected()).toBe('queued')
    expect(launchableCard(bench.db, CARD)).toBeNull()
  })
})
