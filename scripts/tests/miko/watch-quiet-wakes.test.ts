import type { BusEvent, CardActivity, StuckPr, Wake, WatchDeps } from '../../window/watch.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, CARD_STOPPED, MERGE_DONE, OWNER_WAIT_OPENED, PR_CLOSED, REVIEW_RECORDED } from '../../core/events.js'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../../core/machine-sessions.js'
import { ONCE_STORE, OnceStore } from '../../window/watch-store.js'
import { deliverOnce, productionDeps, selectOnce, tick, watchState } from '../../window/watch.js'
import { claudeClient } from '../client/claude-client.js'

const HELD = 2738
const FOREIGN = 2701
const FROM_START = { offset: 0, busId: 0 }
const NOW = Date.parse('2026-12-07T03:00:00.000Z')
const LONG_AGO = '2026-12-07T01:00:00.000Z'

const dirs: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function aDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'watch-quiet-'))
  dirs.push(dir)
  return dir
}

function event(id: number, type: string, cardId: number | null, pr: number | null = null): BusEvent {
  return { id, type, cardId, pr, head: null, payload: '{}', ts: LONG_AGO }
}

interface Fake { deps: WatchDeps, wakes: Wake[], emitted: string[] }

function fakeDeps(bus: BusEvent[], quiet: boolean, extra: { stuck?: StuckPr[], stalls?: CardActivity[] } = {}): Fake {
  const wakes: Wake[] = []
  const emitted: string[] = []
  const deps: WatchDeps = {
    bus: 'fake',
    lastBusId: () => Math.max(0, ...bus.map(each => each.id)),
    busEventsAfter: id => bus.filter(each => each.id > id),
    observedUpTo: () => [],
    witnessedUpTo: () => [],
    deniedUpTo: () => [],
    releasedUpTo: () => [],
    windowPrs: () => new Set(),
    ownRequest: () => false,
    observedHeads: () => [],
    stalls: () => extra.stalls ?? [],
    stuck: () => extra.stuck ?? [],
    wokenStalls: () => new Map(),
    rememberStalls: () => {},
    wokenSignals: () => new Map(),
    rememberSignals: () => {},
    quiet: () => quiet,
    windowHolds: card => card === HELD,
    woken: wake => wakes.push(wake),
    emit: async (line) => {
      emitted.push(line)
    },
    beforeCommit: async () => {},
    beat: () => {},
  }
  return { deps, wakes, emitted }
}

async function once(fake: Fake, card?: number): Promise<void> {
  const dir = aDir()
  const store = OnceStore.open(path.join(dir, ONCE_STORE), { file: path.join(dir, 'legacy.json'), text: undefined }, () => FROM_START)
  try {
    await deliverOnce(store, fake.deps, card, () => NOW)
  }
  finally {
    store.close()
  }
}

const NOISE = [event(1, REVIEW_RECORDED, FOREIGN, 1901), event(2, PR_CLOSED, FOREIGN, 1901)]

describe('miko:watch --once with quiet on wakes the window only on what it has a move for', () => {
  it('with quiet on miko:watch --once stays asleep through a review.recorded and a pr.closed of a card the window does not hold and wakes on an owner wait opened after them', async () => {
    const fake = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], true)
    await once(fake)
    expect(fake.emitted).toHaveLength(1)
    expect(fake.emitted[0]).toMatch(new RegExp(`^bus ${OWNER_WAIT_OPENED.replaceAll('.', '\\.')} card ${FOREIGN} `))
    expect(fake.wakes).toEqual([{ through: 3, lines: 1, quiet: true }])
  })

  it('with quiet on the noise of a foreign card is skipped and moves the cursor past it, with nothing delivered', () => {
    const { deps } = fakeDeps(NOISE, true)
    expect(selectOnce(FROM_START, deps)).toEqual({ line: null, cursor: { offset: 0, busId: 2 } })
  })

  it('with quiet off the same review.recorded wakes the window as before', async () => {
    const fake = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], false)
    await once(fake)
    expect(fake.emitted[0]).toMatch(new RegExp(`^bus ${REVIEW_RECORDED.replaceAll('.', '\\.')} card ${FOREIGN} `))
    expect(fake.wakes).toEqual([{ through: 1, lines: 1, quiet: false }])
  })

  it('with quiet on a merge or a stop wakes the window only for the card it holds, and a board alarm wakes it for any', () => {
    const quietly = (bus: BusEvent[]): string | null | undefined => selectOnce(FROM_START, fakeDeps(bus, true).deps)?.line
    expect(quietly([event(1, MERGE_DONE, FOREIGN, 1901), event(2, CARD_STOPPED, FOREIGN)])).toBeNull()
    expect(quietly([event(1, MERGE_DONE, FOREIGN, 1901), event(2, MERGE_DONE, HELD, 1902)])).toMatch(new RegExp(`^bus ${MERGE_DONE.replaceAll('.', '\\.')} card ${HELD} `))
    expect(quietly([event(1, CARD_STOPPED, HELD)])).toMatch(new RegExp(`^bus ${CARD_STOPPED.replaceAll('.', '\\.')} card ${HELD} `))
    expect(quietly([event(1, BOARD_ALARM, null)])).toMatch(new RegExp(`^bus ${BOARD_ALARM.replaceAll('.', '\\.')} card - `))
  })

  it('with quiet on a stuck pull request and a stalled card do not wake the window, with quiet off they do', () => {
    const extra = { stuck: [{ pr: 1901, cardId: FOREIGN, head: null, reason: 'red CI', priority: null }], stalls: [{ cardId: FOREIGN, lastEventId: 1, lastType: REVIEW_RECORDED, lastTs: LONG_AGO }] }
    const quiet = fakeDeps([], true, extra).deps
    const loud = fakeDeps([], false, extra).deps
    const quietState = { ...watchState(quiet), stuck: new Set<string>(), stalls: new Set<string>() }
    const loudState = { ...watchState(loud), stuck: new Set<string>(), stalls: new Set<string>() }
    expect(tick(quietState, quiet, NOW)).toEqual([])
    expect(tick(loudState, loud, NOW)).toHaveLength(2)
  })

  it('the streaming tick drops a foreign review under quiet and keeps an owner wait', () => {
    const { deps } = fakeDeps([], true)
    const state = watchState(deps)
    const later = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], true).deps
    expect(tick(state, later, NOW)).toEqual([expect.stringMatching(new RegExp(`^bus ${OWNER_WAIT_OPENED.replaceAll('.', '\\.')} `))])
  })
})

describe('the quiet flag is read from the machine limit file', () => {
  it('quiet true in limit.json turns the production watch quiet, and its absence leaves it loud', () => {
    const machine = aDir()
    vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
    const deps = productionDeps(aDir(), path.join(aDir(), 'bus.db'), claudeClient)
    expect(deps.quiet?.()).toBe(false)
    writeFileSync(path.join(machine, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3, quiet: true }))
    expect(deps.quiet?.()).toBe(true)
    writeFileSync(path.join(machine, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3, quiet: false }))
    expect(deps.quiet?.()).toBe(false)
  })
})
