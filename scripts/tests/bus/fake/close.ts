import type { DatabaseSync } from 'node:sqlite'
import type { CloseBus as CardCloseBus, CloseRepository } from '../../../core/repositories/close-repository.js'
import type { alarmOverBudget, recordFreedArtifacts } from '../../../nodes/close/artifact-lifetimes.js'
import type { CloseExecutor, CloseRepositories } from '../../../nodes/close/close-executor.js'
import type { CloseNodeParts } from '../../../nodes/close/close-worker.js'
import type { recordEndedTrees } from '../../../nodes/close/ended-card-trees.js'
import type { Lease, QueuedTask } from './names.js'
import type { FakeNodeWiring } from './node-base.js'
import type { FakeCloseParts } from './readings.js'
import type { NodeStep, RejectionClass } from './store.js'
import { cardJournalOnFakeStore, launchReadsOnFakeStore } from './cards.js'
import { answerCardBodyOf } from './keys.js'
import { nodeProcess } from './lease.js'
import { LEASED, MERGE_DONE, PR_CLOSED } from './names.js'
import { QueueNodeOnFakeStore } from './node-base.js'
import { taskBusOn, TaskQueueFake } from './queue.js'
import { cardBodyIn, cardTreeRootsOnFake, FAKE_TREE_LEFT, GHOST_LINE, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL } from './store.js'

export interface FakeCloseWiring extends FakeNodeWiring {
  repositoriesOf: (db: DatabaseSync) => CloseRepositories
  executor: typeof CloseExecutor
  recordEndedTrees: typeof recordEndedTrees
  keeping?: { recordFreed: typeof recordFreedArtifacts, alarmOver: typeof alarmOverBudget }
}

export class CloseNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly closes: CloseRepository
  private readonly executor: CloseExecutor
  private homeMeasuredAt = Number.NEGATIVE_INFINITY

  constructor(private readonly wiring: FakeCloseWiring, private readonly close: CloseNodeParts) {
    super('close', wiring, close)
    if ((close.artifacts !== undefined || close.home !== undefined) && wiring.keeping === undefined)
      throw new Error('a close node handed artifacts or a home needs the keeping of the home in its wiring')
    const { repositoriesOf, supply: { cards: transitions }, executor: Executor } = wiring
    const { db, reported, clock, parking, silentMs, trees, cwds, mergeDiff } = close
    const repositories = repositoriesOf(db)
    this.closes = repositories.closes
    this.executor = new Executor({ ...repositories, transitions, reported, clock, parking, silentMs, trees, cwds, mergeDiff })
  }

  freeEndedTrees(): void {
    const { endedTrees } = this.close
    if (endedTrees === undefined)
      return
    try {
      this.wiring.recordEndedTrees(this.closes, this.actor, this.ts(), endedTrees())
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] the pass over ended cards' trees failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  freeEndedArtifacts(): void {
    const { artifacts } = this.close
    if (artifacts === undefined)
      return
    try {
      this.wiring.keeping!.recordFreed(this.closes, this.actor, this.ts(), artifacts())
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] the pass over ended artifacts failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  measureHome(): void {
    const { home, clock } = this.close
    const now = clock().getTime()
    if (home === undefined || now - this.homeMeasuredAt < home.everyMs)
      return
    this.homeMeasuredAt = now
    try {
      this.wiring.keeping!.alarmOver(this.closes, this.actor, this.ts(), home.path, home.budget, home.sizes)
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] measuring the construct home failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private keepTheHome(): void {
    this.freeEndedTrees()
    this.freeEndedArtifacts()
    this.measureHome()
  }

  protected override before(): void {
    this.keepTheHome()
  }

  protected override candidatesAt(ts: string): QueuedTask[] {
    return [...super.candidatesAt(ts), ...this.ofReports()]
  }

  protected handle(lease: Lease): NodeStep {
    this.keepTheHome()
    const outcome = this.executor.close(lease)
    if (outcome.kind === 'closed' && outcome.cycle.treeLeft !== null)
      this.wiring.recordEndedTrees(this.closes, this.actor, this.ts(), [{ cardId: lease.cardId, ...outcome.cycle.treeLeft }])
    return outcome
  }

  private ofReports(): QueuedTask[] {
    return this.closes.probesToClose().map((cardId) => {
      const cardBody = this.closes.cardClosed(cardId) ? answerCardBodyOf({ card_body: cardBodyIn(new BusFakeStore(this.db, this.wiring.rejection), cardId) }) : undefined
      return cardBody === undefined ? { queue: 'close', cardId } : { queue: 'close', cardId, cardBody }
    })
  }
}
const TRUE_IN_JSON: readonly unknown[] = [1, true]

export function closeBusOnFakeStore(rejection: RejectionClass, { contract, readOnlyPortAt, worktreeHome, writtenBeforeHistoryEnds }: FakeCloseParts): CardCloseBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { legacyHistory } = launchReadsOnFakeStore(rejection, contract, writtenBeforeHistoryEnds)
  const mergeRecordOf: CardCloseBus['mergeRecordOf'] = (db, pr) => {
    const ofThePr = storeOf(db).events({ types: [MERGE_DONE, PR_CLOSED], pr, legacy: EITHER_JOURNAL })
    const record = ofThePr.find(event => event.type === MERGE_DONE) ?? ofThePr.find(event => event.type === PR_CLOSED && TRUE_IN_JSON.includes(event.data?.merged))
    return record === undefined ? null : record.data ?? {}
  }
  return {
    ...contract,
    ...taskBusOn(db => new TaskQueueFake(storeOf(db), {})) as unknown as Pick<CardCloseBus, 'assertHeld' | 'completeTask' | 'failTask' | 'releaseTask'>,
    eventsOf: (db, query) => storeOf(db).events(query),
    mergeRecordOf,
    mergeCommitOf: (db, pr) => {
      const commit = mergeRecordOf(db, pr)?.commit
      return typeof commit === 'string' ? commit : null
    },
    leasedTasksOfCard: (db, card) => tasksOf(storeOf(db), { card, state: LEASED }) as unknown as ReturnType<CardCloseBus['leasedTasksOfCard']>,
    treeLeft: FAKE_TREE_LEFT,
    cardTreeRoots: cardTreeRootsOnFake(worktreeHome),
    legacyHistory: db => legacyHistory(db).map(line => ({ ...line })),
    ghostLines: busPath => readOnlyPortAt(busPath)<Record<string, unknown>[]>([], db => storeOf(db).events({ types: [GHOST_LINE] }).map(line => line.data ?? {})),
    readOnlyPortAt,
    cardJournal: cardJournalOnFakeStore(rejection),
  }
}
