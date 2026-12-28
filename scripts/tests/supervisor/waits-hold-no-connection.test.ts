import type { HoldBus } from '../../core/card/card-hold.js'
import type { BusEventRow, BusEventsWhere } from '../../core/ports/bus-contract.js'
import type { WaitLiftParts, WaitLiftRepository } from '../../supervisor/wait-lifts.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OWNER_WAIT_OPENED } from '../../core/events/events.js'
import { WAIT_LIFT_ACTOR, WaitLifts } from '../../supervisor/wait-lifts.js'

const SUPERVISOR_DIR = path.join(import.meta.dirname, '../../supervisor')
const FILES_OF_THE_WAITS_AND_THE_QUEUES = ['alarm-clears.ts', 'card-waits.ts', 'wait-lifts.ts', 'release-waits.ts', 'derive-queues.ts']
const NOW = new Date('2026-12-24T10:00:00.000Z')
const CARD = 7
const PR = 70
const MERGED_BY = 12

function openedWait(event: number, id: string, pr: number): BusEventRow {
  const data = { id, need: 'merge', text: `merge #${pr}` }
  return { id: event, ts: NOW.toISOString(), type: OWNER_WAIT_OPENED, actor: 'worker:merge:m', card_id: CARD, pr, head: null, dedupe_key: `${OWNER_WAIT_OPENED}:${id}`, legacy: false, payload: JSON.stringify(data), data }
}

function liftsInMemory(journal: readonly BusEventRow[], mergedPrs: readonly number[]) {
  const closed: string[] = []
  const closeOwnerWait = vi.fn<WaitLiftRepository['closeOwnerWait']>((_ts, _actor, id) => closed.push(id) > 0)
  const waits: WaitLiftRepository = {
    events: (query: BusEventsWhere = {}) => journal.filter(event => query.types === undefined || query.types.includes(event.type)),
    closedWaitIds: () => closed,
    closeOwnerWait,
    openDecisionWaitsOfCard: () => [],
    headPassed: () => null,
    mergeOfPr: pr => mergedPrs.includes(pr) ? MERGED_BY : null,
    inTransaction: work => work(),
    queueTask: () => false,
    cardsWithAState: () => new Map(),
    currentHeadOf: () => null,
    clearAlarm: () => false,
  }
  const parts: WaitLiftParts = {
    waits,
    decidedForTheCardSince: () => false,
    unmergedDependencies: () => [],
    unliftedWaitRows: [],
    cardMerged: () => false,
    pathsOutsideTheTouches: (_card, paths) => paths,
    launchGenerationOf: () => null,
    holds: { events: () => [] } as unknown as HoldBus,
  }
  return { lifts: new WaitLifts(() => NOW, parts), closeOwnerWait }
}

describe('the waits and the queues are given repositories', () => {
  it('no file of the waits and the queues imports node:sqlite', () => {
    expect(FILES_OF_THE_WAITS_AND_THE_QUEUES.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(SUPERVISOR_DIR, file), 'utf8')))).toEqual([])
  })

  it('a wait is lifted through a repository that has no database behind it', () => {
    const { lifts, closeOwnerWait } = liftsInMemory([openedWait(1, 'Q1', PR), openedWait(2, 'Q2', PR + 1)], [PR])
    const answer = `lifted: pull request #${PR} merged`

    expect(lifts.step()).toEqual([`Q1 #${CARD} ${answer}`])
    expect(closeOwnerWait).toHaveBeenCalledExactlyOnceWith(NOW.toISOString(), WAIT_LIFT_ACTOR, 'Q1', answer, 1)
    expect(lifts.step()).toEqual([])
  })
})
