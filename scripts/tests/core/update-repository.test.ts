import type { UpdateBusReads, UpdateCauses, UpdateRow } from '../../core/repositories/update-repository.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, PR_OBSERVED } from '../../core/events/events.js'
import { updateRepositoryOf } from '../../core/repositories/update-repository.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, liveBench } from '../bus/merge-bench.js'
import { UPDATE_READS, updateRepositoryOnTheFake } from '../bus/update-detection.js'

const PLAIN_PR = 3001
const DIRTY_PR = 3002
const FIRST_PRIORITY_PR = 3003
const DRAFT_PR = 3004
const OTHER_BASE_PR = 3005
const CLOSED_PR = 3006
const SENT_AT = 7
const TS = '2026-12-24T10:00:00.000Z'
const TOP_PRIORITY = 'p0'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admittedFirst(bench: MergeBench, cardId: number): void {
  const text = `card: #${cardId} task-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/${cardId}\ntouches: scripts/${cardId}/**\nwho: shift\npriority: ${TOP_PRIORITY}\n\ndo ${cardId}\n`
  BUS_CONTRACT.appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { text, textSha: textSha(text), lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
}

function benchWithPulls(): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  bench.gitHub.open({ number: PLAIN_PR, head: sha('b'), review: 'success' })
  bench.gitHub.open({ number: DIRTY_PR, head: sha('c'), mergeable_state: 'dirty' })
  bench.gitHub.open({ number: FIRST_PRIORITY_PR, head: sha('d') })
  bench.gitHub.open({ number: DRAFT_PR, head: sha('e'), draft: true })
  bench.gitHub.open({ number: OTHER_BASE_PR, head: sha('f'), base: 'release' })
  bench.gitHub.open({ number: CLOSED_PR, head: sha('1') })
  admittedFirst(bench, FIRST_PRIORITY_PR + 100)
  bench.tick()
  bench.gitHub.close(CLOSED_PR, true)
  bench.tick()
  return bench
}

function portWithLiteralCauses(): UpdateBusReads {
  return {
    ...UPDATE_READS,
    aMergeSentToUpdate: `(CASE prs.pr WHEN ${DIRTY_PR} THEN ${SENT_AT} END)`,
    aDependencyUpdateDue: `(prs.pr = ${PLAIN_PR})`,
    aTaskInFlight: (queue, match) => `('${queue}' = 'answer' AND '${match}' = 'live.card_id = prs.card_id' AND prs.pr = ${DIRTY_PR})`,
  }
}

describe('the update repository', () => {
  it('the update repository reads the open pull requests with their update causes', () => {
    const { db } = benchWithPulls()
    const seen: UpdateCauses[] = []
    const repository = updateRepositoryOf(db, portWithLiteralCauses(), TOP_PRIORITY)
    const admitted = repository.openPrsWithTheirUpdateCauses((row) => {
      seen.push(row)
      return row.mergeable === 'dirty'
    })

    expect(seen).toEqual([
      expect.objectContaining({ pr: FIRST_PRIORITY_PR, card_id: FIRST_PRIORITY_PR + 100, head: sha('d'), verdict_on_head: null, sent_at: null, dependency_due: 0, answering: 0 }),
      expect.objectContaining({ pr: PLAIN_PR, card_id: PLAIN_PR + 100, head: sha('b'), verdict_on_head: 'pass', sent_at: null, dependency_due: 1, answering: 0 }),
      expect.objectContaining({ pr: DIRTY_PR, card_id: DIRTY_PR + 100, head: sha('c'), mergeable: 'dirty', sent_at: SENT_AT, dependency_due: 0, answering: 1 }),
    ])
    expect(admitted.map(row => row.pr)).toEqual([DIRTY_PR])
  })

  it('only the open pull requests a merge sent to update are asked for admission as such', () => {
    const { db } = benchWithPulls()
    const asked: UpdateRow[] = []
    const repository = updateRepositoryOf(db, portWithLiteralCauses(), TOP_PRIORITY)
    const sent = repository.openPrsAMergeSentToUpdate(row => asked.push(row) > 0)

    expect(asked.map(row => row.pr)).toEqual([DIRTY_PR])
    expect(sent).toEqual([expect.objectContaining({ pr: DIRTY_PR, head: sha('c'), mergeable: 'dirty', sent_at: SENT_AT })])
    expect(repository.openPrsAMergeSentToUpdate(() => false)).toEqual([])
  })

  it('the re-runs due are read once beside the rows already taken and once alone', () => {
    const { db } = benchWithPulls()
    const taken: UpdateRow[] = [{ pr: PLAIN_PR, card_id: PLAIN_PR + 100, head: sha('b') }]
    const due: UpdateRow = { pr: DIRTY_PR, card_id: DIRTY_PR + 100, head: sha('c') }
    const withTheHeadsARerunIsDueOn = vi.fn<UpdateBusReads['withTheHeadsARerunIsDueOn']>((_db, _pulls, rows) => [...rows, due])
    const repository = updateRepositoryOf(db, { ...UPDATE_READS, withTheHeadsARerunIsDueOn }, TOP_PRIORITY)

    expect(repository.withTheRerunsDue(taken)).toEqual({ rows: [...taken, due], due: [due] })
    for (const [connection, pulls] of withTheHeadsARerunIsDueOn.mock.calls) {
      expect(connection).toBe(db)
      expect(pulls.map(pull => pull.pr)).toEqual([PLAIN_PR, DIRTY_PR, FIRST_PRIORITY_PR, DRAFT_PR, OTHER_BASE_PR, CLOSED_PR])
    }
  })

  it('every read bound to the connection hands its own arguments to the port', () => {
    const { db } = benchWithPulls()
    const order = { groups: [], needUpdate: new Set<number>() }
    const row: UpdateRow = { pr: PLAIN_PR, card_id: PLAIN_PR + 100, head: sha('b') }
    const port = {
      ...UPDATE_READS,
      recordedOrder: vi.fn<UpdateBusReads['recordedOrder']>(() => order),
      aMergeCandidate: vi.fn<UpdateBusReads['aMergeCandidate']>(() => () => true),
      decidedPastRoundLimit: vi.fn<UpdateBusReads['decidedPastRoundLimit']>(() => () => false),
      decisionKeyOf: vi.fn<UpdateBusReads['decisionKeyOf']>(() => 12),
      openUpdates: vi.fn<UpdateBusReads['openUpdates']>(() => [{ cardId: 1 }]),
      rerunDueOn: vi.fn<UpdateBusReads['rerunDueOn']>(() => true),
      taskRow: vi.fn<UpdateBusReads['taskRow']>(() => ({ state: 'completed', event_id: 3 })),
    }
    const repository = updateRepositoryOf(db, port, TOP_PRIORITY)
    const pull = repository.prByNumber(PLAIN_PR)

    expect(pull).toMatchObject({ pr: PLAIN_PR, head: sha('b') })
    expect(repository.prByNumber(1)).toBeNull()
    expect(repository.recordedOrder()).toBe(order)
    expect(repository.aMergeCandidate(TS)(row)).toBe(true)
    expect(repository.decidedPastRoundLimit(TS)(row)).toBe(false)
    expect(repository.decisionKeyOf(TS, 9)).toBe(12)
    expect(repository.openUpdates(TS, [row])).toEqual([{ cardId: 1 }])
    expect(repository.rerunDueOn(pull, sha('b'))).toBe(true)
    expect(repository.taskByKey('update:1')).toEqual({ state: 'completed', event_id: 3 })
    expect(port.recordedOrder).toHaveBeenCalledWith(db)
    expect(port.aMergeCandidate).toHaveBeenCalledWith(db, TS)
    expect(port.decidedPastRoundLimit).toHaveBeenCalledWith(db, TS)
    expect(port.decisionKeyOf).toHaveBeenCalledWith(db, TS, 9)
    expect(port.openUpdates).toHaveBeenCalledWith(db, TS, [row])
    expect(port.rerunDueOn).toHaveBeenCalledWith(db, pull, sha('b'))
    expect(port.taskRow).toHaveBeenCalledWith(db, 'update:1')
  })

  it('the events of a query are the events of the journal the repository is bound to', () => {
    const { db } = benchWithPulls()
    const observed = updateRepositoryOnTheFake(db).events({ types: [PR_OBSERVED], pr: DIRTY_PR })

    expect(observed.length).toBeGreaterThan(0)
    expect(observed.every(event => event.type === PR_OBSERVED && event.pr === DIRTY_PR)).toBe(true)
  })
})
