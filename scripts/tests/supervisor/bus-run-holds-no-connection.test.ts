import type { BusEventDraft, BusReduceCount } from '../../core/ports/bus-contract.js'
import type { HeavyRunSlots, SlotLease } from '../../core/repositories/bus-run-repository.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { GATE_RUN } from '../../core/events/events.js'
import { GateRunSpool } from '../../supervisor/gate-run-spool.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { ReducerPass } from '../../supervisor/reducer-loop.js'
import { BusTickOn, INLINE_REDUCER_STEP, startBusOn, TICK_STEPS } from '../../supervisor/run-process.js'
import { SlotScheduler } from '../../supervisor/scheduler.js'

const SUPERVISOR = path.resolve(import.meta.dirname, '../../supervisor')
const SQLITE = /^(?:node:)?sqlite$/
const NOW = new Date('2026-12-25T12:00:00.000Z')
const SPOOL = 'gate-runs.jsonl'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function slotsInMemory(): { records: HeavyRunSlots, held: Map<string, SlotLease>, silences: number[] } {
  const held = new Map<string, SlotLease>()
  const silences: number[] = []
  const records: HeavyRunSlots = {
    renewMs: 60_000,
    takeSlot: (_ts, { queue, cardId, generation }, actor, { slots, silentMs }) => {
      silences.push(silentMs)
      if ([...held.values()].filter(lease => lease.queue === queue).length >= slots)
        return null
      const lease: SlotLease = { taskKey: `${queue}:${cardId}:${generation}`, queue, cardId, pr: null, head: null, leaseGen: 1, actor }
      held.set(lease.taskKey, lease)
      return lease
    },
    renewSlot: () => {},
    giveSlotBack: (_ts, lease) => void held.delete(lease.taskKey),
    isStaleLease: () => false,
  }
  return { records, held, silences }
}

describe('the run of the bus holds no database connection', () => {
  it('no file of scripts/supervisor imports node:sqlite', () => {
    const files = readdirSync(SUPERVISOR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toEqual(expect.arrayContaining(['run.ts', 'run-process.ts', 'reducer-loop.ts', 'scheduler.ts', 'gate-run-spool.ts', 'composition.ts']))
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(SUPERVISOR, file), 'utf8')).some(({ text }) => SQLITE.test(text)))).toEqual([])
  })

  it('the scheduler gives a slot through a repository that has no database behind it', async () => {
    const { records, held, silences } = slotsInMemory()
    const lines: string[] = []
    const schedulerOf = (session: string, pause: () => Promise<void> = async () => {}): SlotScheduler => new SlotScheduler({ records, clock: () => NOW, session, slots: 1, pause, announce: line => lines.push(line) })
    const first = schedulerOf('first').tryTake('vitest', 812)!
    expect(first).toMatchObject({ taskKey: 'vitest:812:first', actor: 'worker:slot:first' })
    expect(schedulerOf('second').tryTake('vitest', 812)).toBeNull()

    const waiting = schedulerOf('third', async () => schedulerOf('first').release(first))
    expect(await waiting.run({ kind: 'vitest', cardId: 812, command: async () => [...held.keys()].join() === 'vitest:812:third' ? 0 : 1 })).toBe(0)
    expect(lines).toEqual(['[bus:slot] every vitest slot (1) is leased; waiting for one'])
    expect(held.size).toBe(0)
    expect(new Set(silences)).toEqual(new Set([SILENT_MS]))
  })

  it('a tick runs its steps in order over parts that have no database behind them', () => {
    const done: string[] = []
    let head = 0
    const counts: BusReduceCount[] = [{ applied: 1, rejected: 0 }, { applied: 2, rejected: 1 }]
    const reducer = new ReducerPass({
      lastEventId: () => head,
      reducedThrough: () => head,
      reduce: () => counts.shift()!,
      recordReduced: (ts, through, count) => void done.push(`reduced ${ts} ${through} ${count.applied} ${count.rejected}`),
    }, () => NOW, () => {
      head = 5
      done.push('requests')
    })
    const step = (name: string) => (): void => void done.push(name)
    const tick = new BusTickOn((ts) => {
      done.push(`queues ${ts}`)
      return { superseded: [], queued: [] }
    }, reducer, { poll: () => ({ kind: 'ticked' }) }, () => NOW, step('statuses'), step('stalled'), () => ['spooled'], () => 0, step('dead ends')).run()
    expect(done).toEqual(['requests', `reduced ${NOW.toISOString()} 5 3 1`, `queues ${NOW.toISOString()}`, 'statuses', 'stalled', 'dead ends'])
    expect(tick).toMatchObject({ reduced: { applied: 3, rejected: 1 }, spooled: ['spooled'] })
    expect(tick?.steps.map(each => each.step)).toEqual([TICK_STEPS[0], INLINE_REDUCER_STEP, ...TICK_STEPS.slice(1)])
  })

  it('the start of the bus closes the waits of ended cards at the time of its clock', () => {
    expect(startBusOn({ closeWaitsOfEndedCards: ts => [ts] }, () => NOW)).toEqual([NOW.toISOString()])
  })

  it('a run the bus refuses stays in the spool under its own line number, beside the line that does not parse', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-run-spool-'))
    roots.push(root)
    const file = path.join(root, 'tree', SPOOL)
    mkdirSync(path.dirname(file))
    const lineOf = (dedupeKey: string): string => JSON.stringify({ ts: NOW.toISOString(), type: GATE_RUN, actor: 'gate', cardId: null, pr: null, head: null, dedupeKey, payload: {} })
    writeFileSync(file, `${[lineOf('good'), '', lineOf('refused'), '{broken', lineOf('again')].join('\n')}\n`)
    const asked: BusEventDraft[] = []
    const spool = new GateRunSpool({ takeGateRuns: (runs) => {
      asked.push(...runs)
      return [{ kind: 'imported' }, { kind: 'refused', error: new Error('not now') }, { kind: 'again' }]
    } }, { homes: [root], spool: SPOOL }, '')
    expect(spool.step()).toEqual([
      `${GATE_RUN} spool ${file}: imported 1, already on the bus 1`,
      `${GATE_RUN} spool ${file}: line 3 left in place, the bus refused it (not now)`,
      expect.stringContaining(`${file}: line 4 left in place, not JSON`),
    ])
    expect(asked.map(run => run.dedupeKey)).toEqual(['good', 'refused', 'again'])
    expect(readFileSync(file, 'utf8')).toBe(`${lineOf('refused')}\n{broken\n`)
  })
})
