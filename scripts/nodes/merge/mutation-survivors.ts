import type { SurvivingMutant, SurvivorsOfRun } from '../../ci/mutants/survivors.js'
import type { BusEventDraft } from '../../core/bus-contract.js'
import type { MutationRepository } from '../../core/repositories/mutation-repository.js'
import type { PullRequestRuns } from '../../ports/ci-reading.js'
import { MUTATIONS_JOB } from '../../ci/mutants/survivors.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM } from '../../core/events.js'
import { COMPLETED_RUN } from '../../ports/ci-reading.js'
import { SKIPPED_CONCLUSION } from './weights-drift.js'

export type ModuleRegistry = Readonly<Record<string, readonly string[]>>

export interface MergedHead {
  pr: number
  card: number
  head: string
}

export type MutationsRun
  = | { kind: 'ended', run: number }
    | { kind: 'going' }
    | { kind: 'no-job' }
    | { kind: 'later', why: string }

export interface SurvivorAlarms {
  told: () => ReadonlySet<string>
  tell: (merged: MergedHead, why: string) => void
}

export interface MutationSurvivorsParts {
  merged: () => readonly MergedHead[]
  runOn: (head: string) => MutationsRun
  artifactOf: (run: number, head: string) => SurvivorsOfRun
  mutations: Pick<MutationRepository, 'survived'>
  together: (work: () => void) => void
  releaseOf: (card: number) => string | null
  modules: () => ModuleRegistry
  alarms: SurvivorAlarms
  clock: () => Date
}

export type SurvivorsOutcome
  = | { kind: 'recorded', pr: number, survivors: number, added: number }
    | { kind: 'going', pr: number }
    | { kind: 'no-job', pr: number }
    | { kind: 'later', pr: number, why: string }
    | { kind: 'unread', pr: number, why: string }

export interface SurvivorsWatch {
  watch: () => SurvivorsOutcome[]
}

export const MUTATION_SURVIVORS_ACTOR = 'worker:merge:mutation-survivors'
export const MUTATIONS_UNREAD = 'mutation_survivors_unread'
export const HEADS_ASKED_IN_A_TURN = 5

export function mutationsRunOn(ci: PullRequestRuns, head: string): MutationsRun {
  const run = ci.pullRequestRunOn(head)
  if (run.kind === 'failed')
    return { kind: 'later', why: run.reason }
  if (run.value === null)
    return { kind: 'no-job' }
  const { databaseId, status } = run.value
  const jobs = ci.jobsOfRun(databaseId)
  if (jobs.kind === 'failed')
    return { kind: 'later', why: jobs.reason }
  const conclusion = jobs.value.jobs.find(each => each.name === MUTATIONS_JOB)?.conclusion
  if (conclusion === SKIPPED_CONCLUSION || (conclusion === undefined && status === COMPLETED_RUN))
    return { kind: 'no-job' }
  return conclusion === undefined || conclusion === '' ? { kind: 'going' } : { kind: 'ended', run: databaseId }
}

export function moduleOfFile(registry: ModuleRegistry, file: string): string | null {
  return Object.entries(registry).find(([, files]) => files.includes(file))?.[0] ?? null
}

export function unreadRefOf({ pr, head }: MergedHead): string {
  return `${pr}:${head}`
}

export function unreadAlarm(merged: MergedHead, why: string, ts: string): BusEventDraft {
  const ref = unreadRefOf(merged)
  return { ts, type: BOARD_ALARM, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${MUTATIONS_UNREAD}:${ref}`, payload: { reason: MUTATIONS_UNREAD, ref, detail: `pull request #${merged.pr} of card #${merged.card}: ${why}` }, legacy: false }
}

export function survivorsLine(outcome: SurvivorsOutcome): string | null {
  switch (outcome.kind) {
    case 'recorded':
      return `mutations: pull request #${outcome.pr} left ${outcome.survivors} survivors, ${outcome.added} of them new to the bus`
    case 'later':
      return `mutations: pull request #${outcome.pr} is asked again on a later turn: ${outcome.why}`
    case 'unread':
      return `mutations: the survivors of pull request #${outcome.pr} are not known and not asked again: ${outcome.why}`
    case 'going':
    case 'no-job':
      return null
  }
}

export class MutationSurvivorsWatch implements SurvivorsWatch {
  private readonly settled = new Set<string>()
  private readonly askedOn = new Map<string, number>()
  private turn = 0

  constructor(private readonly parts: MutationSurvivorsParts) {}

  watch(): SurvivorsOutcome[] {
    this.turn += 1
    return this.due().map(merged => this.settle(merged))
  }

  private due(): MergedHead[] {
    const turnOf = (merged: MergedHead): number => this.askedOn.get(unreadRefOf(merged)) ?? 0
    const told = this.parts.alarms.told()
    return this.parts.merged()
      .filter(merged => !this.settled.has(unreadRefOf(merged)) && !told.has(unreadRefOf(merged)))
      .sort((a, b) => turnOf(a) - turnOf(b) || b.pr - a.pr)
      .slice(0, HEADS_ASKED_IN_A_TURN)
  }

  private settle(merged: MergedHead): SurvivorsOutcome {
    const ref = unreadRefOf(merged)
    this.askedOn.set(ref, this.turn)
    const outcome = this.outcomeOf(merged)
    if (outcome.kind !== 'going' && outcome.kind !== 'later')
      this.settled.add(ref)
    return outcome
  }

  private outcomeOf(merged: MergedHead): SurvivorsOutcome {
    const { pr, head } = merged
    try {
      const run = this.parts.runOn(head)
      if (run.kind !== 'ended')
        return { ...run, pr }
      const artifact = this.parts.artifactOf(run.run, head)
      if (artifact.kind === 'read')
        return { kind: 'recorded', pr, survivors: artifact.survivors.length, added: this.record(merged, artifact.survivors) }
      if (artifact.kind === 'unread')
        this.parts.alarms.tell(merged, artifact.why)
      return { ...artifact, pr }
    }
    catch (error) {
      return { kind: 'later', pr, why: messageOf(error) }
    }
  }

  private record({ pr, card, head }: MergedHead, survivors: readonly SurvivingMutant[]): number {
    const { mutations, together, releaseOf, modules, clock } = this.parts
    if (survivors.length === 0)
      return 0
    const ts = clock().toISOString()
    const release = releaseOf(card)
    const registry = modules()
    let added = 0
    together(() => {
      added = survivors.filter(survivor => mutations.survived(ts, MUTATION_SURVIVORS_ACTOR, head, { ...survivor, card, pr, release, module: moduleOfFile(registry, survivor.file) })).length
    })
    return added
  }
}
