import type { MutantsLeft, NightMutant, NightOfRun, NightReport, NightUnchecked, PackOutcomes, SurvivingMutant, SurvivorsLeft, SurvivorsOfRun } from '../../ci/mutants/survivors.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { MutationRepository, Survivor } from '../../core/repositories/mutation-repository.js'
import type { CiRead, MergedMutations, PullRequestRuns, PullRequestWorkflow } from '../../ports/ci-reading.js'
import { isRefusedForTheContract, MUTATIONS_JOB, NIGHT_ARTIFACT } from '../../ci/mutants/survivors.js'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { GONE_MUTATION, KILLED_MUTATION, mutationIdOf, OPEN_MUTATION, UNCHECKED_MUTATION } from '../../core/quality/mutation-record.js'
import { ONCE_PER_RUN } from '../../core/repositories/mutation-repository.js'
import { CI_WORKFLOW, COMPLETED_RUN, MUTATIONS_WORKFLOW } from '../../ports/ci-reading.js'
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

export interface UnreadSource {
  ref: string
  name: string
}

export interface ToldAlarm {
  ref?: unknown
  detail?: unknown
}

export interface SurvivorAlarms {
  told: () => ReadonlySet<string>
  tell: (source: UnreadSource, why: string) => void
}

export interface OwnerOfPull {
  card: number
  release: string | null
}

export interface NightRuns {
  finished: () => CiRead<number[]>
  reportOf: (run: number) => NightOfRun
  read: () => ReadonlySet<number>
  markRead: (run: number, head: string) => void
  ownerOf: (pr: number) => OwnerOfPull | null
}

export interface PackVerdictReader {
  judged: (merged: MergedHead, run: number, outcomes: PackOutcomes | undefined) => void
  withoutARun: (merged: MergedHead, why: string) => void
  unread: (merged: MergedHead, why: string) => void
}

export interface MutationSurvivorsParts {
  on: () => boolean
  merged: () => readonly MergedHead[]
  runOn: (head: string) => MutationsRun
  artifactOf: (run: number, head: string) => SurvivorsOfRun
  nights: NightRuns
  packs: PackVerdictReader
  mutations: Pick<MutationRepository, 'survived' | 'unchecked' | 'killed' | 'gone' | 'record'>
  together: (work: () => void) => void
  releaseOf: (card: number) => string | null
  modules: () => ModuleRegistry
  alarms: SurvivorAlarms
  clock: () => Date
}

interface AddedToTheBus {
  added: number
  uncheckedAdded: number
}

interface NightWritten {
  killed: number
  survived: number
  gone: number
  unchecked: number
  unowned: number[]
}

export type HeadOutcome
  = | { kind: 'recorded', pr: number, survivors: number, unchecked: number, unnamed: number } & AddedToTheBus
    | { kind: 'going', pr: number }
    | { kind: 'no-job', pr: number }
    | { kind: 'later', pr: number, why: string }
    | { kind: 'unread', pr: number, why: string }

export type NightOutcome
  = | { kind: 'night', run: number } & NightWritten
    | { kind: 'nights-later', why: string }
    | { kind: 'night-later', run: number, why: string }
    | { kind: 'night-unread', run: number, why: string }

export type SurvivorsOutcome = HeadOutcome | NightOutcome

export interface SurvivorsWatch {
  watch: () => SurvivorsOutcome[]
}

type ClosedState = typeof KILLED_MUTATION | typeof GONE_MUTATION
type Standing = Pick<MutationRecord, 'state' | 'reason' | 'card' | 'pr' | 'release'>

export const MUTATION_SURVIVORS_ACTOR = 'worker:merge:mutation-survivors'
export const MUTATIONS_UNREAD = 'mutation_survivors_unread'
export const HEADS_ASKED_IN_A_TURN = 5
export const NIGHTS_ASKED_IN_A_TURN = 5
export const NIGHTS_LISTED_EVERY_MS = 10 * 60_000
export const NIGHT_READ_COMMAND = 'mutations-night-read'
export const NO_MUTATIONS_JOB = 'no mutations job ran on the head of its pull request'
export const NAMED_BY_A_NIGHT_FIRST = 'a night judged it before the bus had a record of it'

type JobInRun = MutationsRun | { kind: 'unlisted', ended: boolean }

function mutationsJobIn(ci: PullRequestRuns, head: string, workflow: PullRequestWorkflow): JobInRun {
  const run = ci.pullRequestRunOn(head, workflow)
  if (run.kind === 'failed')
    return { kind: 'later', why: run.reason }
  if (run.value === null)
    return { kind: 'unlisted', ended: true }
  const { databaseId, status } = run.value
  const jobs = ci.jobsOfRun(databaseId)
  if (jobs.kind === 'failed')
    return { kind: 'later', why: jobs.reason }
  const conclusion = jobs.value.jobs.find(each => each.name === MUTATIONS_JOB)?.conclusion
  if (conclusion === undefined)
    return { kind: 'unlisted', ended: status === COMPLETED_RUN }
  if (conclusion === SKIPPED_CONCLUSION)
    return { kind: 'no-job' }
  return conclusion === '' ? { kind: 'going' } : { kind: 'ended', run: databaseId }
}

export function mutationsRunOn(ci: PullRequestRuns, head: string): MutationsRun {
  const inCi = mutationsJobIn(ci, head, CI_WORKFLOW)
  if (inCi.kind !== 'unlisted')
    return inCi
  const inMutations = mutationsJobIn(ci, head, MUTATIONS_WORKFLOW)
  if (inMutations.kind !== 'unlisted')
    return inMutations
  return inCi.ended && inMutations.ended ? { kind: 'no-job' } : { kind: 'going' }
}

export function finishedNights(ci: Pick<MergedMutations, 'artifactsStored'>): CiRead<number[]> {
  const stored = ci.artifactsStored(NIGHT_ARTIFACT)
  return stored.kind === 'failed' ? stored : { kind: 'read', value: [...new Set(stored.value.filter(({ fromMain }) => fromMain).map(({ run }) => run))] }
}

export function moduleOfFile(registry: ModuleRegistry, file: string): string | null {
  return Object.entries(registry).find(([, files]) => files.includes(file))?.[0] ?? null
}

export function unreadRefOf({ pr, head }: MergedHead): string {
  return `${pr}:${head}`
}

function sourceOfHead(merged: MergedHead): UnreadSource {
  return { ref: unreadRefOf(merged), name: `pull request #${merged.pr} of card #${merged.card}` }
}

function sourceOfNight(run: number): UnreadSource {
  return { ref: `night:${run}`, name: `night run ${run}` }
}

function sourceWithNoCard(pr: number): UnreadSource {
  return { ref: `no-card:${pr}`, name: `pull request #${pr}` }
}

export function unreadAlarm({ ref, name }: UnreadSource, why: string, ts: string): BusEventDraft {
  return { ts, type: BOARD_ALARM, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${MUTATIONS_UNREAD}:${ref}`, payload: { reason: MUTATIONS_UNREAD, ref, detail: `${name}: ${why}` }, legacy: false }
}

export function refsToldForGood(alarms: readonly ToldAlarm[]): Set<string> {
  return new Set(alarms.filter(({ detail }) => !isRefusedForTheContract(String(detail))).map(({ ref }) => String(ref)))
}

export function nightReadDraft(run: number, head: string, ts: string): BusEventDraft {
  return { ts, type: COMMAND_EXECUTED, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head, dedupeKey: `${COMMAND_EXECUTED}:${NIGHT_READ_COMMAND}:${run}`, payload: { command: NIGHT_READ_COMMAND, run, ok: true }, legacy: false }
}

function unnamedNote(unnamed: number): string {
  return unnamed === 0 ? '' : `; ${unnamed} more were unchecked and are not known: its artifact carries only their number`
}

function unownedNote(unowned: readonly number[]): string {
  return unowned.length === 0 ? '' : `; not recorded, the bus knows no card of ${unowned.map(pr => `#${pr}`).join(', ')}`
}

export function survivorsLine(outcome: SurvivorsOutcome): string | null {
  switch (outcome.kind) {
    case 'recorded':
      return `mutations: pull request #${outcome.pr} left ${outcome.survivors} survivors, ${outcome.added} of them new to the bus, and ${outcome.unchecked} unchecked, ${outcome.uncheckedAdded} of them new to the bus${unnamedNote(outcome.unnamed)}`
    case 'later':
      return `mutations: pull request #${outcome.pr} is asked again on a later turn: ${outcome.why}`
    case 'unread':
      return `mutations: the survivors of pull request #${outcome.pr} are not known and not asked again: ${outcome.why}`
    case 'night':
      return `mutations: night run ${outcome.run} is read: ${outcome.killed} killed, ${outcome.survived} survived, ${outcome.gone} gone, ${outcome.unchecked} unchecked that are new to the bus or have a new reason${unownedNote(outcome.unowned)}`
    case 'nights-later':
      return `mutations: the night runs are asked again on a later turn: ${outcome.why}`
    case 'night-later':
      return `mutations: night run ${outcome.run} is asked again on a later turn: ${outcome.why}`
    case 'night-unread':
      return `mutations: the outcomes of night run ${outcome.run} are not known and not asked again: ${outcome.why}`
    case 'going':
    case 'no-job':
      return null
  }
}

class NightRecorder {
  readonly written: NightWritten = { killed: 0, survived: 0, gone: 0, unchecked: 0, unowned: [] }
  private readonly handled = new Set<string>()
  private readonly owners = new Map<number, OwnerOfPull | null>()
  private readonly ts: string
  private readonly registry: ModuleRegistry

  constructor(private readonly parts: MutationSurvivorsParts, private readonly run: number, private readonly head: string, readonly standing: Map<string, Standing>) {
    this.ts = parts.clock().toISOString()
    this.registry = parts.modules()
  }

  write({ survivors, killed, gone, unchecked }: NightReport): void {
    this.each(survivors, (id, mutant) => this.survive(id, mutant))
    this.each(killed, (id, mutant) => this.close(KILLED_MUTATION, id, mutant))
    this.each(gone, (id, mutant) => this.close(GONE_MUTATION, id, mutant))
    this.each(unchecked, (id, mutant) => this.leaveUnchecked(id, mutant))
    for (const pr of this.written.unowned)
      this.parts.alarms.tell(sourceWithNoCard(pr), `the bus knows no card of it, so the mutations night run ${this.run} names for it are not recorded`)
    this.parts.nights.markRead(this.run, this.head)
  }

  private each<Mutant extends NightMutant>(mutants: readonly Mutant[], handle: (id: string, mutant: Mutant) => void): void {
    for (const mutant of mutants) {
      const id = mutationIdOf(mutant)
      if (this.handled.has(id))
        continue
      handle(id, mutant)
      if (this.standingOf(id) !== null)
        this.handled.add(id)
    }
  }

  private survive(id: string, mutant: NightMutant): void {
    const seen = this.placed(id, mutant)
    if (seen === null)
      return
    this.written.survived += Number(this.parts.mutations.survived(this.ts, MUTATION_SURVIVORS_ACTOR, this.head, seen, this.run, ONCE_PER_RUN))
    this.standing.set(id, { ...seen, state: OPEN_MUTATION, reason: null })
  }

  private close(state: ClosedState, id: string, mutant: NightMutant): void {
    if (this.standingOf(id) === null)
      this.see(id, mutant, NAMED_BY_A_NIGHT_FIRST)
    const known = this.standingOf(id)
    if (known === null)
      return
    this.written[state] += Number(this.parts.mutations[state](this.ts, MUTATION_SURVIVORS_ACTOR, this.head, id, this.run, ONCE_PER_RUN))
    this.standing.set(id, { ...known, state, reason: null })
  }

  private leaveUnchecked(id: string, mutant: NightUnchecked): void {
    const known = this.standingOf(id)
    if (known?.state === OPEN_MUTATION || (known?.state === UNCHECKED_MUTATION && known.reason === mutant.reason))
      return
    this.written.unchecked += Number(this.see(id, mutant, mutant.reason))
  }

  private see(id: string, mutant: NightMutant, reason: string): boolean {
    const seen = this.placed(id, mutant)
    if (seen === null)
      return false
    this.standing.set(id, { ...seen, state: UNCHECKED_MUTATION, reason })
    return this.parts.mutations.unchecked(this.ts, MUTATION_SURVIVORS_ACTOR, this.head, { ...seen, reason }, this.run, ONCE_PER_RUN)
  }

  private standingOf(id: string): Standing | null {
    return this.standing.get(id) ?? this.parts.mutations.record(id)
  }

  private placed(id: string, { file, line, operator, source, replacement, pr }: NightMutant): Survivor | null {
    const owner = this.ownerOf(pr)
    const known = owner === null ? this.standingOf(id) : { ...owner, pr }
    if (known === null) {
      if (!this.written.unowned.includes(pr))
        this.written.unowned.push(pr)
      return null
    }
    return { file, line, operator, source, replacement, card: known.card, pr: known.pr, release: known.release, module: moduleOfFile(this.registry, file) }
  }

  private ownerOf(pr: number): OwnerOfPull | null {
    const asked = this.owners.get(pr)
    if (asked !== undefined)
      return asked
    const owner = this.parts.nights.ownerOf(pr)
    this.owners.set(pr, owner)
    return owner
  }
}

export class MutationSurvivorsWatch implements SurvivorsWatch {
  private readonly settled = new Set<string>()
  private readonly askedOn = new Map<string, number>()
  private nights: readonly number[] = []
  private nightsListedAt = Number.NEGATIVE_INFINITY
  private standingInTurn = new Map<string, Standing>()
  private turn = 0

  constructor(private readonly parts: MutationSurvivorsParts) {}

  watch(): SurvivorsOutcome[] {
    if (!this.parts.on())
      return []
    this.turn += 1
    return [...this.due().map(merged => this.settle(merged)), ...this.watchNights()]
  }

  private due(): MergedHead[] {
    const turnOf = (merged: MergedHead): number => this.askedOn.get(unreadRefOf(merged)) ?? 0
    const told = this.parts.alarms.told()
    return this.parts.merged()
      .filter(merged => !this.settled.has(unreadRefOf(merged)) && !told.has(unreadRefOf(merged)))
      .sort((a, b) => turnOf(a) - turnOf(b) || b.pr - a.pr)
      .slice(0, HEADS_ASKED_IN_A_TURN)
  }

  private settle(merged: MergedHead): HeadOutcome {
    const ref = unreadRefOf(merged)
    this.askedOn.set(ref, this.turn)
    const outcome = this.outcomeOf(merged)
    if (outcome.kind !== 'going' && outcome.kind !== 'later')
      this.settled.add(ref)
    return outcome
  }

  private outcomeOf(merged: MergedHead): HeadOutcome {
    const { pr, head } = merged
    try {
      const run = this.parts.runOn(head)
      if (run.kind === 'no-job')
        this.parts.packs.withoutARun(merged, NO_MUTATIONS_JOB)
      if (run.kind !== 'ended')
        return { ...run, pr }
      const artifact = this.parts.artifactOf(run.run, head)
      if (artifact.kind === 'read')
        return { kind: 'recorded', pr, survivors: artifact.survivors.length, unchecked: artifact.unchecked.length, unnamed: artifact.unnamed, ...this.record(merged, run.run, artifact) }
      if (artifact.kind === 'unread')
        this.leaveUnread(merged, artifact.why)
      return { ...artifact, pr }
    }
    catch (error) {
      return { kind: 'later', pr, why: messageOf(error) }
    }
  }

  private leaveUnread(merged: MergedHead, why: string): void {
    this.parts.packs.unread(merged, why)
    this.parts.alarms.tell(sourceOfHead(merged), why)
  }

  private record(merged: MergedHead, run: number, artifact: SurvivorsLeft): AddedToTheBus {
    const counted = this.recordLeft(merged, run, artifact)
    this.parts.packs.judged(merged, run, artifact.packs)
    return counted
  }

  private recordLeft({ pr, card, head }: MergedHead, run: number, { survivors, unchecked }: MutantsLeft): AddedToTheBus {
    const { mutations, together, releaseOf, modules, clock } = this.parts
    const counted: AddedToTheBus = { added: 0, uncheckedAdded: 0 }
    if (survivors.length + unchecked.length === 0)
      return counted
    const ts = clock().toISOString()
    const release = releaseOf(card)
    const registry = modules()
    const placed = <Mutant extends SurvivingMutant>(mutant: Mutant): Mutant & Survivor => ({ ...mutant, card, pr, release, module: moduleOfFile(registry, mutant.file) })
    together(() => {
      counted.added = survivors.filter(survivor => mutations.survived(ts, MUTATION_SURVIVORS_ACTOR, head, placed(survivor), run)).length
      counted.uncheckedAdded = unchecked.filter(mutant => mutations.unchecked(ts, MUTATION_SURVIVORS_ACTOR, head, placed(mutant), run)).length
    })
    return counted
  }

  private watchNights(): NightOutcome[] {
    this.standingInTurn = new Map()
    try {
      const refused = this.listNights()
      return [...refused, ...this.nightsDue().map(run => this.settleNight(run))]
    }
    catch (error) {
      return [{ kind: 'nights-later', why: messageOf(error) }]
    }
  }

  private listNights(): NightOutcome[] {
    const now = this.parts.clock().getTime()
    if (now - this.nightsListedAt < NIGHTS_LISTED_EVERY_MS)
      return []
    this.nightsListedAt = now
    const finished = this.parts.nights.finished()
    if (finished.kind === 'failed')
      return [{ kind: 'nights-later', why: finished.reason }]
    this.nights = finished.value
    return []
  }

  private nightsDue(): number[] {
    if (this.nights.length === 0)
      return []
    const turnOf = (run: number): number => this.askedOn.get(sourceOfNight(run).ref) ?? 0
    const read = this.parts.nights.read()
    const told = this.parts.alarms.told()
    this.nights = this.nights.filter(run => !read.has(run) && !told.has(sourceOfNight(run).ref))
    return [...this.nights].sort((a, b) => turnOf(a) - turnOf(b) || a - b).slice(0, NIGHTS_ASKED_IN_A_TURN)
  }

  private settleNight(run: number): NightOutcome {
    const source = sourceOfNight(run)
    this.askedOn.set(source.ref, this.turn)
    try {
      const report = this.parts.nights.reportOf(run)
      if (report.kind === 'read')
        return { kind: 'night', run, ...this.recordNight(run, report) }
      if (report.kind === 'later')
        return { kind: 'night-later', run, why: report.why }
      this.parts.alarms.tell(source, report.why)
      return { kind: 'night-unread', run, why: report.why }
    }
    catch (error) {
      return { kind: 'night-later', run, why: messageOf(error) }
    }
  }

  private recordNight(run: number, report: NightReport): NightWritten {
    const recorder = new NightRecorder(this.parts, run, report.head, new Map(this.standingInTurn))
    this.parts.together(() => recorder.write(report))
    this.standingInTurn = recorder.standing
    return recorder.written
  }
}
