import type { AdmitsWitness, HeldTask, WitnessRepository, witnessRepositoryOf, WitnessRow } from '../../core/repositories/witness-repository.js'
import type { settleSource } from '../../supervisor/derive-queues.js'
import { POLICY_DENIED, WITNESS_RECORDED } from '../../core/events/events.js'
import { WITHDRAWN } from '../../core/events/stored-event.js'
import { ABSORBED_CLOSE, witnessRecordOf, witnessSubjectOf } from '../../policy/witness-denial.js'

export type QueuedWitness = ReturnType<WitnessRepository['openWitnesses']>[number]
type WitnessRequeue = ReturnType<NonNullable<ReturnType<typeof settleSource>['requeue']>>[number]
type WitnessEvent = ReturnType<WitnessRepository['events']>[number]
type WitnessRecordReads = Parameters<typeof witnessRecordOf>[0]
type BusConnection = Parameters<typeof witnessRepositoryOf>[0]

export interface WitnessSource<Connection> {
  queue: 'witness'
  requeue: (db: Connection, ts: string) => WitnessRequeue[]
}

export interface WitnessParts {
  repositoryOf: (db: BusConnection) => WitnessRepository
  namesWitnesses: AdmitsWitness
}

const WITNESS = 'witness'
const QUEUES_HELD_BY_A_WITNESS: readonly string[] = ['merge', 'close']

function latestWitnessDenialOf(repository: WitnessRepository, task: HeldTask): WitnessEvent | undefined {
  return repository.events({ types: [POLICY_DENIED], card: task.card_id, head: task.head!, newestFirst: true })
    .find(denied => denied.data?.reason === WITNESS && denied.data.command === task.queue)
}

function greenOnTheDeniedBase(repository: WitnessRepository, task: HeldTask, denied: WitnessEvent): boolean {
  const base = denied.data?.base
  return base !== undefined && base !== null && repository.events({ types: [WITNESS_RECORDED], card: task.card_id, head: task.head!, since: task.event_id })
    .some(green => green.data?.verdict === 'green' && green.data.base === base)
}

function aWitnessNowGreen(repository: WitnessRepository, task: HeldTask): boolean {
  const denied = latestWitnessDenialOf(repository, task)
  return denied !== undefined && greenOnTheDeniedBase(repository, task, denied)
}

function byTaskKey(a: HeldTask, b: HeldTask): number {
  return a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0
}

function withdrawnOnAWitnessNowGreen(repository: WitnessRepository): WitnessRequeue[] {
  return repository.allTasks()
    .filter(task => QUEUES_HELD_BY_A_WITNESS.includes(task.queue) && task.state === WITHDRAWN && task.head !== null
      && aWitnessNowGreen(repository, task) && (task.queue === 'close' || repository.anOpenPrOnTheHead(task.pr, task.head)))
    .sort(byTaskKey)
    .map(task => ({ task_key: task.task_key, queue: task.queue as WitnessRequeue['queue'], card_id: task.card_id, pr: task.pr, head: task.head, failure: task.event_id }))
}

function isTheLatestWitnessDenial(repository: WitnessRepository, ask: WitnessEvent, cardId: number, head: string): boolean {
  return repository.events({ types: [POLICY_DENIED], card: cardId, head, newestFirst: true })
    .find(denied => denied.data?.reason === WITNESS)
    ?.id === ask.id
}

function candidateOnAnAbsorbedClose(repository: WitnessRepository, ask: WitnessEvent): (WitnessRow & { card_body: string })[] {
  const { card_id: cardId, pr, head, data } = ask
  if (data?.command !== ABSORBED_CLOSE || typeof data.base === 'string' || cardId === null || pr === null || head === null)
    return []
  const reads: WitnessRecordReads = { ofCard: (card, query) => repository.events({ ...query, card }) }
  const subject = witnessSubjectOf(reads, cardId)
  if (subject === null || witnessRecordOf(reads, cardId, head, null, subject.cardBody) !== null || !isTheLatestWitnessDenial(repository, ask, cardId, head))
    return []
  return [{ pr, card_id: cardId, head, card_body: subject.cardBody }]
}

function candidatesOnAnAbsorbedClose(repository: WitnessRepository): WitnessRow[] {
  return repository.events({ types: [POLICY_DENIED], mentions: ABSORBED_CLOSE }).flatMap(ask => candidateOnAnAbsorbedClose(repository, ask))
}

export function witnessCandidates(repository: WitnessRepository, ts: string, namesWitnesses: AdmitsWitness): QueuedWitness[] {
  return repository.openWitnesses(ts, [...repository.candidatesOnNoRecord(), ...repository.candidatesOnADeniedBase(), ...candidatesOnAnAbsorbedClose(repository), ...repository.candidatesOnMain(namesWitnesses)])
}

export function witnessSource<Connection>(repositoryOf: (db: Connection) => WitnessRepository): WitnessSource<Connection> {
  return { queue: 'witness', requeue: db => withdrawnOnAWitnessNowGreen(repositoryOf(db)) }
}
