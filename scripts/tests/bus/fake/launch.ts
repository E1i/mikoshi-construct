import type { DatabaseSync } from 'node:sqlite'
import type { parseParkingFile } from '../../../../src/card/parking.js'
import type { ShiftTask } from '../../../../src/card/task-file.js'
import type { cardReadsOf } from '../../../core/card/card-reads.js'
import type { handoffDirOf } from '../../../core/layout/handoff-dir.js'
import type { BusCardTransitions, ReadOnlyBusAccess } from '../../../core/ports/bus-contract.js'
import type { TreePullRequestBus } from '../../../core/repositories/tree-pull-request-repository.js'
import type { LadderSteps } from '../../../ladder/ladder-starter.js'
import type { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../../ladder/ladder.js'
import type { reviewOf } from '../../../ladder/verdict.js'
import type { builtHandoff, continuationRefusal, eddiesEvidence, sessionWrittenPart } from '../../../nodes/launch/continuation.js'
import type { LaunchDutyParts, LaunchStep } from '../../../nodes/launch/launch-duty-contract.js'
import type { CardStarter, LaunchBus, LaunchReads, StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { NextCardOf, SessionContinuer, SessionTaking, ShiftCardStarter, StarterPlaces, StarterPorts } from '../../../nodes/launch/launch-starter.js'
import type { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import type { renderPrompt } from '../../../nodes/launch/prompt.js'
import type { collectReport, missingReportDetail, recordedExitCode } from '../../../nodes/launch/report-collect.js'
import type { SessionStart } from '../../../nodes/launch/session-continuation.js'
import type { ClientAdapter } from '../../../ports/client/contract.js'
import type { readyForSession, TreePreparer } from '../../../ports/prepare-tree.js'
import type { cardSessionOverlay, cardSizeIn, sessionEnv } from '../../../ports/session.js'
import type { heartbeatEnv } from '../../../supervisor/heartbeat.js'
import type { Lease } from './names.js'
import type { FakeNodeDeclaration, FakeNodeRun, NodeSupplyOnFakeStore } from './node-base.js'
import type { StoreDatabase } from './queue.js'
import type { DetectionMode, NodeStep, RejectionClass } from './store.js'
import { cardJournalOnFakeStore } from './cards.js'
import { contractOnFakeStore } from './contract.js'
import { openOwnerWaitOnFakeStore } from './decisions.js'
import { generationOf } from './keys.js'
import { FakeStaleLease, nodeProcess } from './lease.js'
import { CARD_ADMITTED, CARD_STARTED, COMPLETED, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASED, STALE_ADMISSION, STOPPED } from './names.js'
import { NodeOnFakeStore, nodeSupplyOnFakeStore } from './node-base.js'
import { busOnFakeStore, taskBusOn, TaskQueueFake } from './queue.js'
import { admissionsIn, busWriteOn, childLogOn, handedInstance, machineOverloadedLine, notOnTheFake, replacesTheAdmission, timeoutUnderLoadOutside } from './readings.js'
import { BusFakeStore, cardTreeOf, FAKE_WORKTREE_HOME_VARIABLE, UNRECORDED_VERSION } from './store.js'

export function treePrBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, allowancesOf: TreePullRequestBus['allowancesOf'] = () => () => []): TreePullRequestBus {
  const { openBus } = busOnFakeStore(Database, rejection)
  return {
    ...contractOnFakeStore(rejection, { openReadOnly: openBus, cardVersion: { current: UNRECORDED_VERSION, of: () => UNRECORDED_VERSION } }),
    open: openBus,
    cardReads: cardJournalOnFakeStore(rejection),
    allowancesOf,
    ownerWait: openOwnerWaitOnFakeStore(rejection),
  }
}
const MACHINE_OVERLOADED = 'machine-overloaded'

export function launchBusOnFakeStore(rejection: RejectionClass, reads: LaunchReads, openExisting: LaunchBus['openExisting']): Omit<LaunchBus, 'ChildLog' | 'launches'> & { ChildLog: ReturnType<typeof childLogOn> } {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const tasks = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  return {
    ...reads,
    ...tasks,
    LEASED,
    COMPLETED,
    STOPPED,
    STALE_ADMISSION,
    LAUNCH_STOP_WITH_NO_PULL_REQUEST,
    MACHINE_OVERLOADED,
    StaleLease: FakeStaleLease,
    ChildLog: childLogOn(tasks),
    openExisting,
    inTransaction: (db, work) => storeOf(db).within(work),
    generationOfKey: (key, { queue, cardId, pr, head }) => generationOf({ task_key: key, queue, card_id: cardId, pr: pr ?? null, head: head ?? null }).generation,
    replacingAdmission: (db, card, generation) => {
      const admissions = admissionsIn(storeOf(db), card)
      return generation !== undefined && replacesTheAdmission(admissions, generation) ? admissions.at(-1)! : null
    },
    appendTask: tasks.appendedAndReduced,
    instanceOf: handedInstance,
    ownerWait: openOwnerWaitOnFakeStore(rejection),
    machineOverloadedLine,
    timeoutUnderLoadOutside,
  }
}

const UNSUPPLIED_CARDS = new Proxy({} as BusCardTransitions, { get: notOnTheFake('a card transition before the node runs') })

export interface LaunchNodeParts extends Omit<LaunchDutyParts, 'launches'> {
  db: DatabaseSync
}

export interface FakeLaunchWiring {
  rejection: RejectionClass
  bus: LaunchBus
  duty: typeof LaunchDuty
  declared?: FakeNodeDeclaration
}

export class LaunchNodeOnFakeStore extends NodeOnFakeStore {
  private readonly duty: LaunchDuty
  private readonly supplied: NodeSupplyOnFakeStore

  constructor({ rejection, bus, duty: Duty, declared }: FakeLaunchWiring, parts: LaunchNodeParts) {
    const { db, ...dutyParts } = parts
    const { clock, session, mode, env, silentMs } = dutyParts
    const supplied = nodeSupplyOnFakeStore(UNSUPPLIED_CARDS)
    super('launch', { rejection, supply: supplied, db, clock, session, mode, env, silentMs })
    this.supplied = supplied
    this.duty = new Duty(bus, {
      actor: this.actor,
      cards: () => supplied.cards,
      delayOn: (lease, reason, until) => this.delayOn(lease as Lease, reason, until),
    }, { ...dutyParts, launches: bus.launches(db) })
    if (declared !== undefined)
      this.declare(declared)
  }

  override async run({ supply, ...turns }: FakeNodeRun): Promise<void> {
    Object.assign(this.supplied, supply)
    await super.run(turns)
  }

  stopOverdue(): number[] {
    return this.duty.stopOverdue()
  }

  protected override passDuty(): void {
    this.duty.passDuty()
  }

  expireUnstartedLeases(): string[] {
    return this.duty.expireUnstartedLeases()
  }

  nextCard(ending: StartedCard, cardId: number): ReturnType<LaunchDuty['nextCard']> {
    return this.duty.nextCard(ending, cardId)
  }

  candidates(): ReturnType<LaunchDuty['candidates']> {
    return this.duty.candidates()
  }

  protected override executes(): boolean {
    return this.duty.executes()
  }

  protected override leaseOrder(): ReturnType<LaunchDuty['leaseOrder']> {
    return this.duty.leaseOrder()
  }

  protected override derivedCandidates(): ReturnType<LaunchDuty['derivedCandidates']> {
    return this.duty.derivedCandidates()
  }

  protected handle(lease: Lease): LaunchStep {
    return this.duty.handle(lease)
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.duty.stepLine(step as LaunchStep) ?? super.stepLine(step)
  }
}

export interface FakeStarterParts {
  client: ClientAdapter
  bodyOf?: StarterPorts['read']
  header?: { text: string, render: typeof renderPrompt, decided?: (task: Parameters<typeof renderPrompt>[1]) => Parameters<typeof renderPrompt>[1] }
  report?: { treeFile: StarterPorts['treeFile'], written: typeof sessionWrittenPart }
  session?: { repo: string, env: NodeJS.ProcessEnv, originEnv: Readonly<Record<string, string>>, sizeIn: typeof cardSizeIn, overlay: typeof cardSessionOverlay, sessionEnv: typeof sessionEnv, heartbeatEnv: typeof heartbeatEnv }
  spawn?: { prepare: TreePreparer, ready: typeof readyForSession, detached: StarterPorts['spawnDetached'] }
  cut?: { env: NodeJS.ProcessEnv, busPath: string, windowMarks: readonly string[], taskStart: (args: string[], env: NodeJS.ProcessEnv) => string }
  carry?: StarterPorts['carry']
}

export function starterPortsOnFakeStore({ client, bodyOf = () => null, header, report, session, spawn, cut, carry }: FakeStarterParts): StarterPorts {
  return {
    client,
    read: bodyOf,
    cut: cut === undefined
      ? notOnTheFake('the cut of a tree')
      : ({ branch, card }) => {
          cut.taskStart(['--silent', 'task:start', branch, '--card', card.line], { ...cut.env, ...Object.fromEntries(cut.windowMarks.map(mark => [mark, ''])) })
          return cardTreeOf(cut.env, cut.busPath, String(card.id))
        },
    base: notOnTheFake('the base of a tree'),
    spawnDetached: spawn === undefined
      ? notOnTheFake('the spawn of a session')
      : (detached) => {
          const unprepared = spawn.ready(detached.cwd, spawn.prepare)
          if (unprepared !== null)
            console.error(`[${nodeProcess('launch')}] card session in ${detached.cwd}: ${unprepared}`)
          return spawn.detached(detached)
        },
    pgidOf: notOnTheFake('the group of a session'),
    identityOf: notOnTheFake('the identity of a session'),
    kill: notOnTheFake('the kill of a session'),
    uuid: notOnTheFake('the id of a session'),
    envOf: session === undefined
      ? notOnTheFake('the environment of a session')
      : (cardId, stamp) => ({ ...session.sessionEnv(client, session.env, cardId, session.overlay(client, session.repo, session.env, session.sizeIn(bodyOf(cardId)))), ...session.heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' }, stamp), ...session.originEnv }),
    prompt: header === undefined ? notOnTheFake('the prompt of a session') : (task, places) => header.render(header.text, header.decided?.(task) ?? task, places),
    changedPaths: notOnTheFake('the changed paths of a tree'),
    readReport: report === undefined
      ? notOnTheFake('the report of a session')
      : (file) => {
          const saved = report.treeFile(file)
          return saved === null ? null : report.written(saved.content)
        },
    cardSessions: () => [],
    readTranscript: notOnTheFake('the transcript of a session'),
    treeFile: notOnTheFake('a file of a tree'),
    ...(carry === undefined ? {} : { carry }),
  }
}

export interface FakeOldTrees {
  oldHome: string
  exists: (tree: string) => boolean
  portAt: (busPath: string) => ReadOnlyBusAccess
}

export type CardTreeOnFakeStore = (env: NodeJS.ProcessEnv, busPath: string, id: string, oldHome?: string, exists?: (tree: string) => boolean) => string

export function cardTreeOnFakeStore(rejection: RejectionClass, old: FakeOldTrees): CardTreeOnFakeStore {
  return (env, busPath, id, oldHome = old.oldHome, exists = old.exists) => {
    const now = cardTreeOf(env, busPath, id)
    const before = `${oldHome}/mc-${id}`
    if ((env[FAKE_WORKTREE_HOME_VARIABLE] ?? '') !== '' || !exists(before))
      return now
    const servesTheOldHome = busPath === `${oldHome.slice(0, oldHome.lastIndexOf('/'))}/bus.db`
    const startedThere = (): boolean => old.portAt(busPath)<unknown>(null, db => new BusFakeStore(db, rejection).events({ types: [CARD_STARTED], card: Number(id), present: ['worktree'] }).at(-1)?.data?.worktree) === before
    return servesTheOldHome || startedThere() ? before : now
  }
}

export interface FakeLaunchReports {
  reportPath: (launchDir: string, card: string) => string
  treeFile: StarterPorts['treeFile']
}

function savedSince({ treeFile }: FakeLaunchReports, launchDir: string, start: SessionStart): boolean {
  const files = [`report-${start.cardId}.md`, `report-${start.cardId}-brief.md`].flatMap(file => treeFile(`${launchDir}/${file}`) ?? [])
  return files.some(file => file.mtimeMs >= Date.parse(start.ts))
}

export function reportSinceOnFakeStore(reports: FakeLaunchReports): (launchDir: string) => (start: SessionStart) => string | null {
  return launchDir => (start) => {
    const saved = reports.treeFile(reports.reportPath(launchDir, String(start.cardId)))
    return saved !== null && savedSince(reports, launchDir, start) ? saved.content : null
  }
}

export interface FakeReportCollection extends FakeLaunchReports {
  collect: (worktree: string, saved: string) => ReturnType<typeof collectReport>
  missing: typeof missingReportDetail
  exitCode: typeof recordedExitCode
}

export function reportCollectorOnFakeStore(reports: FakeReportCollection): (launchDir: string) => (card: StartedCard, start: SessionStart) => string | null {
  return launchDir => (card, start) => {
    const collection = reports.collect(card.worktree, reports.reportPath(launchDir, String(start.cardId)))
    const leftBefore = collection.kind === 'absent' && savedSince(reports, launchDir, start)
    return collection.kind === 'collected' || leftBefore ? null : reports.missing(start.cardId, collection, reports.exitCode(launchDir, start.cardId, Date.parse(start.ts)))
  }
}

export interface FakeTreeReads {
  commitsAhead: (worktree: string, base: string) => string
  changedPaths: (worktree: string) => readonly string[]
}

function owesEditMapOnFake(tree: FakeTreeReads, { worktree, base }: StartedCard): boolean {
  try {
    const code = tree.changedPaths(worktree).filter(changed => !/^(?:\.changeset\/|\.construct\/report\.md$)/.test(changed))
    return code.length === 0 && Number(tree.commitsAhead(worktree, base)) === 0
  }
  catch {
    return false
  }
}

export interface FakeHandoffParts extends FakeLaunchReports, FakeTreeReads {
  built: typeof builtHandoff
  write: (file: string, text: string) => void
  diff: (worktree: string, base: string) => string
  lastSteps: (worktree: string, session: string) => string[] | null
}

export function handoffBuilderOnFakeStore(parts: FakeHandoffParts): (launchDir: string) => (card: StartedCard, start: SessionStart, body: string | null) => void {
  const diffOf = ({ worktree, base }: StartedCard): string => {
    try {
      return `${parts.changedPaths(worktree).join('\n')}\n\n${parts.diff(worktree, base)}`
    }
    catch (error) {
      return `the tree diff cannot be read: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  return launchDir => (card, start, body) => {
    const saved = parts.reportPath(launchDir, String(start.cardId))
    parts.write(saved, parts.built({ cardId: start.cardId, session: card.session, report: parts.treeFile(saved)?.content ?? null, diff: diffOf(card), body, steps: parts.lastSteps(card.worktree, card.session), owesEditMap: owesEditMapOnFake(parts, card) }))
  }
}

export type AdmissionReader = (cardId: number) => Record<string, unknown> | null

export function admissionInOnFakeStore(rejection: RejectionClass, cardsOf: (db: DatabaseSync) => Pick<ReturnType<typeof cardReadsOf>, 'admittedBodyOf'>): (db: DatabaseSync, cardId: number) => ReturnType<AdmissionReader> {
  return (db, cardId) => {
    const body = cardsOf(db).admittedBodyOf(cardId)
    return body === null ? null : new BusFakeStore(db, rejection).events({ ids: [body.admission_event_id], card: cardId, types: [CARD_ADMITTED] })[0]?.data ?? null
  }
}

export function busAdmissionOnFakeStore(portAt: (busPath: string) => ReadOnlyBusAccess, admissionIn: ReturnType<typeof admissionInOnFakeStore>): (busPath: string) => AdmissionReader {
  return busPath => cardId => portAt(busPath)<ReturnType<AdmissionReader>>(null, db => admissionIn(db, cardId))
}

export interface FakeLegacyWithdrawal {
  open: (busPath: string) => DatabaseSync
  withdraw: (db: DatabaseSync, ts: string) => readonly string[]
  reason: string
}

export function runWithdrawLegacyOnFakeStore({ open, withdraw, reason }: FakeLegacyWithdrawal): (busPath: string, clock: () => Date) => number {
  return (busPath, clock) => {
    const keys = busWriteOn(open)(busPath)(db => withdraw(db, clock().toISOString()))
    for (const line of [...keys.map(key => `${key}: withdrawn (${reason}); nothing started`), `${keys.length} withdrawn`])
      console.log(`[${nodeProcess('launch')}] ${line}`)
    return 0
  }
}

export function ladderTreeOnFakeStore(exists: (tree: string) => boolean, env: NodeJS.ProcessEnv, busPath: string, treeOf: CardTreeOnFakeStore = cardTreeOf): LadderSteps['tree'] {
  return ({ card }) => {
    const tree = treeOf(env, busPath, String(card.id))
    return exists(tree) ? tree : null
  }
}

export interface FakeLadderFiles {
  variable: string
  dirOf: typeof handoffDirOf
  briefPathOf: typeof briefPathOf
  tasksFilePathOf: typeof tasksFilePathOf
  tasksFileText: typeof tasksFileText
  read: (file: string) => string | null
  write: (file: string, text: string) => void
}

export interface LadderHandoffOnFakeStore {
  repoHandoffEnv: (env: NodeJS.ProcessEnv, repo: string, home: string) => NodeJS.ProcessEnv
  repoLadderSteps: (repo: string, env: NodeJS.ProcessEnv, busPath: string, home: string) => Pick<LadderSteps, 'brief' | 'tasksFile'>
}

type FakeHandoffFiles = Omit<FakeLadderFiles, 'variable' | 'dirOf'>

function handoffFilesOf(files: FakeHandoffFiles, handoffDir: string, repo: string): Pick<LadderSteps, 'brief' | 'tasksFile'> {
  return {
    brief: ({ card }) => files.briefPathOf(handoffDir, card),
    tasksFile: ({ card }) => {
      const file = files.tasksFilePathOf(handoffDir, card)
      const text = files.tasksFileText(card, { repo, handoffDir, brief: files.briefPathOf(handoffDir, card) })
      const saved = files.read(file)
      if (saved !== null && saved !== text)
        throw new Error(`${file} exists and holds another tasks file; nothing launched`)
      if (saved === null)
        files.write(file, text)
      return file
    },
  }
}

export function ladderHandoffOnFakeStore(files: FakeLadderFiles): LadderHandoffOnFakeStore {
  return {
    repoHandoffEnv: (env, repo, home) => ({ ...env, [files.variable]: files.dirOf(env, home, repo) }),
    repoLadderSteps: (repo, env, _busPath, home) => handoffFilesOf(files, files.dirOf(env, home, repo), repo),
  }
}

export interface FakeLadderBodies extends FakeHandoffFiles {
  ghostLinesText: (busPath: string) => string
  exists: (tree: string) => boolean
  step: typeof ladderStep
  briefBody: typeof briefBody
  reviewBody: typeof reviewBody
  reviewOf: typeof reviewOf
}

export function handoffLadderStepsOnFakeStore(files: FakeLadderBodies): (handoffDir: string, repo: string, env: NodeJS.ProcessEnv, busPath: string) => LadderSteps {
  return (handoffDir, repo, env, busPath) => ({
    ...handoffFilesOf(files, handoffDir, repo),
    tree: ladderTreeOnFakeStore(files.exists, env, busPath),
    stepOf: ({ card }) => files.step({ journal: files.ghostLinesText(busPath), brief: files.read(files.briefPathOf(handoffDir, card)) }, card),
    body: ({ card, touches }, step, client) => {
      const brief = files.briefPathOf(handoffDir, card)
      return step === 'brief' ? files.briefBody(client, card, brief) : files.reviewBody(client, card, brief, files.reviewOf(touches))
    },
  })
}

export interface FakeSessionResults extends FakeLaunchReports, FakeTreeReads {
  refusal: typeof continuationRefusal
  eddiesJournalPath: (worktree: string) => string
  evidence: typeof eddiesEvidence
}

export interface SessionResultsOnFake {
  hasCommitsAhead: (card: StartedCard) => boolean
  reportWrittenSince: (launchDir: string, start: SessionStart) => boolean
  handoffWrittenSince: (launchDir: string) => (card: StartedCard, start: SessionStart) => boolean
  reportResultLine: (launchDir: string) => (start: SessionStart) => string | null
  eddiesWarned: (card: StartedCard) => boolean
}

const RESULT_LINE = 'result: '

export function sessionResultsOnFake(parts: FakeSessionResults): SessionResultsOnFake {
  const reportOf = (launchDir: string, { cardId }: SessionStart): ReturnType<StarterPorts['treeFile']> => parts.treeFile(parts.reportPath(launchDir, String(cardId)))
  return {
    hasCommitsAhead: ({ worktree, base }) => {
      try {
        return Number(parts.commitsAhead(worktree, base)) > 0
      }
      catch {
        return true
      }
    },
    reportWrittenSince: (launchDir, start) => savedSince(parts, launchDir, start),
    handoffWrittenSince: launchDir => (card, start) => {
      const report = reportOf(launchDir, start)
      return report !== null && report.mtimeMs >= Date.parse(start.ts) && parts.refusal(report.content, owesEditMapOnFake(parts, card)) === null
    },
    reportResultLine: launchDir => (start) => {
      const report = savedSince(parts, launchDir, start) ? reportOf(launchDir, start) : null
      return report?.content.split('\n').find(line => line.startsWith(RESULT_LINE)) ?? null
    },
    eddiesWarned: ({ worktree, session }) => {
      const journal = parts.treeFile(parts.eddiesJournalPath(worktree))
      return journal !== null && parts.evidence(journal.content, session).warned
    },
  }
}

export const FAKE_CARD_TEXT_HEADING = 'The card text this session runs on:'

export interface FakeCardText {
  continuePrompt: string
  parse: typeof parseParkingFile
}

export function continuedOnCardTextOnFake({ continuePrompt, parse }: FakeCardText, bodyOf: StarterPorts['read']): (task: ShiftTask) => ShiftTask {
  return (task) => {
    const text = task.body.startsWith(continuePrompt) ? bodyOf(task.card.id) : null
    const parsed = text === null ? null : parse(`${task.card.id}.md`, text)
    return parsed?.kind === 'parked' ? { ...task, body: `${task.body}\n\n${FAKE_CARD_TEXT_HEADING}\n\n${parsed.parked.task.body}` } : task
  }
}

export interface FakeLaunchPlaces {
  launchDirOf: (home: string, busPath: string) => string
  machineBusPath: (home: string) => string
  treePr: (repo: string) => string
}

export function launchPlacesOnFake({ launchDirOf, machineBusPath, treePr }: FakeLaunchPlaces): (home: string, repo: string, busPath?: string) => StarterPlaces {
  return (home, repo, busPath = machineBusPath(home)) => ({ launchDir: launchDirOf(home, busPath), treePr: treePr(repo) })
}

export interface FakeTakingRun {
  starter: CardStarter
  continuer?: SessionContinuer
  taking?: ShiftCardStarter
}

export interface FakeLaunchRun extends FakeTakingRun {
  busPath: string
  session: string
  pause: (ms: number) => Promise<unknown>
  isolation: LaunchNodeParts['isolation']
  launchDir: string
}

export function shiftLaunchRunOnFake(starter: ShiftCardStarter, run: Omit<FakeLaunchRun, keyof FakeTakingRun>): FakeLaunchRun {
  return { ...run, starter, continuer: starter, taking: starter }
}

export function takingPartsOnFake(Taking: typeof SessionTaking): (run: FakeTakingRun, nextCard: NextCardOf) => Pick<FakeTakingRun, 'starter' | 'continuer'> {
  return ({ starter, continuer, taking }, nextCard) => {
    const wrapped = taking === undefined ? null : new Taking(taking, nextCard, Date.now)
    return { starter: wrapped ?? starter, continuer: wrapped ?? continuer }
  }
}

export interface FakeLaunchBuild {
  wiring: FakeLaunchWiring
  taking: typeof SessionTaking
  silentMs: number
  partsOf: (run: FakeLaunchRun) => Partial<LaunchNodeParts>
}

export interface LaunchNodeBuilderOnFakeStore {
  build: (db: DatabaseSync, mode: DetectionMode) => LaunchNodeOnFakeStore
  built: () => LaunchNodeOnFakeStore | undefined
}

export function launchNodeBuilderOnFakeStore({ wiring, taking, silentMs, partsOf }: FakeLaunchBuild): (run: FakeLaunchRun, over?: Partial<LaunchNodeParts>) => LaunchNodeBuilderOnFakeStore {
  return (run, over = {}) => {
    let node: LaunchNodeOnFakeStore | undefined
    const { starter, continuer } = takingPartsOnFake(taking)(run, (ending, cardId) => node?.nextCard(ending, cardId) ?? null)
    return {
      build: (db, mode) => {
        node = new LaunchNodeOnFakeStore(wiring, { silentMs, clock: () => new Date(), env: {}, session: run.session, isolation: run.isolation, ...partsOf(run), ...over, db, mode, starter, continuer })
        return node
      },
      built: () => node,
    }
  }
}
