import type { MergeBusReads, MergeOrder, MergeParts, MergePr, MergeRow, MergeRules } from '../../core/repositories/merge-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mergeRepositoryOf } from '../../core/repositories/merge-repository.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../../core/repositories/merge-repository.ts')
const TS = '2026-12-24T10:00:00.000Z'
const LATER_TS = '2026-12-24T12:00:00.000Z'
const HEAD = 'a'.repeat(40)
const TASK = { card_id: 7, pr: 70, event_id: 10 }
const ROW: MergeRow = { pr: 70, card_id: 7, head: HEAD }
const PULL = { pr: 70, card_id: 7, head: HEAD, state: 'open' } as MergePr
const ORDER: MergeOrder = { groups: [{ prs: [70], turn: 70 }], needUpdate: new Set() }
const LATER_SHARDS = {
  named: 'SELECT event_id FROM shards WHERE until IS NULL AND card_id = tasks.card_id AND pr = tasks.pr',
  window: 'SELECT event_id FROM shards WHERE until > ?',
}
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

function busWithShards(...shards: { event: number, card?: number, pr?: number, until?: string }[]): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  opened.push(db)
  db.exec('CREATE TABLE shards (event_id INTEGER, card_id INTEGER, pr INTEGER, until TEXT)')
  for (const { event, card = null, pr = null, until = null } of shards)
    db.prepare('INSERT INTO shards VALUES (?, ?, ?, ?)').run(event, card, pr, until)
  return db
}

function readings() {
  const admits = (): boolean => true
  const bus = {
    withdrawn: 'withdrawn',
    questionOpen: 'owner_question_open',
    cardReads: vi.fn<MergeBusReads['cardReads']>(),
    byId: vi.fn<MergeBusReads['byId']>(() => ({ type: 'task.failed', data: null })),
    events: vi.fn<MergeBusReads['events']>(() => [{ id: 1, ts: TS, data: null }]),
    tasksOfQueue: vi.fn<MergeBusReads['tasksOfQueue']>(() => []),
    recordedOrder: vi.fn<MergeBusReads['recordedOrder']>(() => ORDER),
    holdsTheTurn: vi.fn<MergeBusReads['holdsTheTurn']>(() => true),
    noTurnHeldBeside: vi.fn<MergeBusReads['noTurnHeldBeside']>(() => false),
    rowsWithAPass: vi.fn<MergeBusReads['rowsWithAPass']>(() => [ROW]),
    rowsWithoutAPass: vi.fn<MergeBusReads['rowsWithoutAPass']>(() => [{ ...ROW, pr: 71 }]),
    decidedPastRoundLimit: vi.fn<MergeBusReads['decidedPastRoundLimit']>(() => admits),
    openMerges: vi.fn<MergeBusReads['openMerges']>(() => [{ cardId: 7 }]),
  }
  const rules = {
    prs: vi.fn<MergeRules['prs']>(() => [PULL]),
    mergeDecided: vi.fn<MergeRules['mergeDecided']>(() => 120),
    reviewedUnderTheCardDecision: vi.fn<MergeRules['reviewedUnderTheCardDecision']>(() => admits),
    mergedCards: vi.fn<MergeRules['mergedCards']>(() => [8]),
    fastLane: vi.fn<NonNullable<MergeRules['fastLane']>>(() => true),
    bus,
  }
  return { bus, rules, admits }
}

function portOf(rules: MergeRules = readings().rules): MergeParts {
  return { rules, laterShards: LATER_SHARDS }
}

describe('the merge repository', () => {
  it('the merge repository tells a shard later than a task from an earlier one', () => {
    const later = mergeRepositoryOf(busWithShards({ event: 11, card: 7, pr: 70 }), portOf())
    expect(later.aNamedShardLaterThan(TASK)).toBe(true)
    expect(later.aNamedShardLaterThan({ ...TASK, event_id: 11 })).toBe(false)
    expect(later.aNamedShardLaterThan({ ...TASK, card_id: 8 })).toBe(false)
    expect(later.aNamedShardLaterThan({ ...TASK, pr: 71 })).toBe(false)
    expect(later.aWindowShardLaterThan(TS, TASK)).toBe(false)
    expect(mergeRepositoryOf(busWithShards({ event: 9, card: 7, pr: 70 }), portOf()).aNamedShardLaterThan(TASK)).toBe(false)
  })

  it('a window shard counts while it is live at the time asked, whatever the card', () => {
    const merges = mergeRepositoryOf(busWithShards({ event: 11, until: LATER_TS }), portOf())
    expect(merges.aWindowShardLaterThan(TS, TASK)).toBe(true)
    expect(merges.aWindowShardLaterThan(LATER_TS, TASK)).toBe(false)
    expect(merges.aWindowShardLaterThan(TS, { ...TASK, event_id: 11 })).toBe(false)
    expect(merges.aNamedShardLaterThan(TASK)).toBe(false)
  })

  it('every reading of the port is asked on the connection the repository was bound to', () => {
    const db = busWithShards()
    const { bus, rules, admits } = readings()
    const merges = mergeRepositoryOf(db, portOf(rules))

    expect(merges).toMatchObject({ withdrawn: 'withdrawn', questionOpen: 'owner_question_open' })
    expect([merges.holdsTheTurn(ORDER, 70), merges.noTurnHeldBeside(ORDER, 70)]).toEqual([true, false])
    expect(merges.pullRequests()).toEqual([PULL])
    expect(rules.prs).toHaveBeenCalledExactlyOnceWith(db)
    expect(merges.mergedCards()).toEqual([8])
    expect(rules.mergedCards).toHaveBeenCalledExactlyOnceWith(db)
    expect(merges.events({ types: ['x'], pr: 70 })).toHaveLength(1)
    expect(bus.events).toHaveBeenCalledExactlyOnceWith(db, { types: ['x'], pr: 70 })
    expect(merges.eventById(5)).toEqual({ type: 'task.failed', data: null })
    expect(bus.byId).toHaveBeenCalledExactlyOnceWith(db, 5)
    expect(merges.tasksOfQueue('merge')).toEqual([])
    expect(bus.tasksOfQueue).toHaveBeenCalledExactlyOnceWith(db, 'merge')
    expect(merges.recordedOrder()).toBe(ORDER)
    expect(bus.recordedOrder).toHaveBeenCalledExactlyOnceWith(db)
    expect(merges.rowsWithAPass([PULL], [8])).toEqual([ROW])
    expect(bus.rowsWithAPass).toHaveBeenCalledExactlyOnceWith(db, [PULL], [8])
    expect(merges.rowsWithoutAPass([PULL], [8])).toEqual([{ ...ROW, pr: 71 }])
    expect(bus.rowsWithoutAPass).toHaveBeenCalledExactlyOnceWith(db, [PULL], [8])
    expect(merges.openMerges(TS, [ROW])).toEqual([{ cardId: 7 }])
    expect(bus.openMerges).toHaveBeenCalledExactlyOnceWith(db, TS, [ROW])
    expect(merges.mergeDecided(TS, 70, HEAD)).toBe(120)
    expect(rules.mergeDecided).toHaveBeenCalledExactlyOnceWith(db, TS, 70, HEAD)
    expect(merges.reviewedUnderTheCardDecision(TS)).toBe(admits)
    expect(rules.reviewedUnderTheCardDecision).toHaveBeenCalledExactlyOnceWith(db, TS)
    expect(merges.decidedPastRoundLimit(TS)).toBe(admits)
    expect(bus.decidedPastRoundLimit).toHaveBeenCalledExactlyOnceWith(db, TS)
    expect(merges.inTheFastLane(ROW)).toBe(true)
    expect(rules.fastLane).toHaveBeenCalledExactlyOnceWith(db, ROW)
  })

  it('rules that name no fast lane put no row in it', () => {
    expect(mergeRepositoryOf(busWithShards(), portOf({ ...readings().rules, fastLane: undefined })).inTheFastLane(ROW)).toBe(false)
  })

  it('imports nothing from the nodes, the policy or the supervisor', () => {
    const specifiers = [...readFileSync(REPOSITORY, 'utf8').matchAll(/from '([^']+)'/g)].map(match => match[1])
    expect(specifiers.length).toBeGreaterThan(0)
    expect(specifiers.filter(specifier => /(?:nodes|policy|supervisor)\//.test(specifier!))).toEqual([])
  })
})
