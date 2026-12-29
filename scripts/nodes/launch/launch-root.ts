import type { ShiftTask } from '../../../src/card/task-file.js'
import type { BusLease } from '../../core/ports/bus-contract.js'
import type { CardBodyReader } from '../../intake/parking-reads.js'
import type { LadderSteps } from '../../ladder/ladder-starter.js'
import type { Programs } from '../../ports/child-process.js'
import type { ClientAdapter, Role, SessionMeasures } from '../../ports/client/contract.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { TreePreparer } from '../../ports/prepare-tree.js'
import type { LauncherWaits } from '../../ports/tree-publish.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { SlotFiller } from './filler.js'
import type { LaunchDutyParts, LaunchStep } from './launch-duty-contract.js'
import type { CardStarter, LaunchClientRefusal, QueuedLaunch, StartedCard } from './launch-executor.js'
import type { NextCardOf, SessionContinuer, StarterPlaces, StarterPorts } from './launch-starter.js'
import type { SessionStart } from './session-continuation.js'
import type { TreeFile } from './session-journal.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseParkingFile } from '../../../src/card/parking.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { cardSessionsIn } from '../../core/card/card-bodies.js'
import { cardReadsOf, closedWaitIds } from '../../core/card/card-reads.js'
import { busCardDecisions, withCardDecisions } from '../../core/decisions/card-decisions.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { busPathOf, defaultBusPath, machineBusPath } from '../../core/layout/bus-path.js'
import { messageOf } from '../../core/layout/errors.js'
import { FACTORY_RUNTIME } from '../../core/layout/factory-paths.js'
import { HANDOFF_DIR_VARIABLE, handoffDirOf } from '../../core/layout/handoff-dir.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { eddiesJournalPath, reportPath, treeReportPath } from '../../core/session/places.js'
import { LadderCardStarter } from '../../ladder/ladder-starter.js'
import { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../ladder/ladder.js'
import { reviewOf } from '../../ladder/verdict.js'
import { cardDecisionLines } from '../../policy/shards.js'
import { outputOf, processPrograms } from '../../ports/child-process.js'
import { cardIsolationCommand } from '../../ports/client/claude/adapter.js'
import { measuredOr } from '../../ports/client/contract.js'
import { loadedCodeSha, processGit } from '../../ports/git.js'
import { ghApi } from '../../ports/github.js'
import { HOST_THERMAL } from '../../ports/host-thermal.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { prepareTree, readyForSession } from '../../ports/prepare-tree.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { cardSessionOverlay, cardSizeIn, clientCommand, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, sessionEnv, WINDOW_VARIABLE } from '../../ports/session.js'
import { CARD_SESSION_SANDBOX, sessionFence } from '../../ports/shift-settings.js'
import { builtTreePr, HTTPS_ORIGIN_ENV, launchDirOf, openNotedLauncherWait, TREE_PR_ENTRY, treeHoldsACommit, treePrCommand, treePrPublisher } from '../../ports/tree-publish.js'
import { treeOriginIn } from '../../ports/worktree.js'
import { BUILD_DIR, BUILT_MODULE, builtEntryOf, installedPackage } from '../../supervisor/bg.js'
import { cardBodiesAt, LAUNCH_BUS, launchSessionEnv, mutationFiller, nodeLiveness, nodeSupply, recordedClientOfTheBus, rulesOf } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { LAUNCH_NODE } from '../node-rows.js'
import { builtHandoff, continuationRefusal, CONTINUE_PROMPT, eddiesEvidence, reachedContextLine, sessionWrittenPart, stoppedOnSpend } from './continuation.js'
import { LAUNCH_LOG_PREFIX } from './lane-assign.js'
import { confinementIn, gitChangedPaths, killQuietly, psIdentity, psPgid, SessionTaking, ShiftCardStarter, spawnDetached } from './launch-starter.js'
import { LEGACY_REASON, WITHDRAW_LEGACY_FLAG, withdrawLegacyLaunchTasks } from './launch-withdraw.js'
import { LaunchDuty } from './launch-worker.js'
import { renderPrompt } from './prompt.js'
import { collectReport, missingReportDetail, recordedExitCode, usageLimitResetOf } from './report-collect.js'

export { LAUNCH_BUS } from '../../supervisor/composition.js'
export const PREFIX = LAUNCH_LOG_PREFIX
export { LAUNCH_NODE }

const { Node } = LAUNCH_BUS

type BusConnection = ReturnType<typeof LAUNCH_BUS.open>
type NodeRepository = ConstructorParameters<typeof LAUNCH_BUS.Node>[1]['repository']
type DetectionMode = LaunchDutyParts['mode']

export interface LaunchNodeParts extends Omit<LaunchDutyParts, 'launches'> {
  db: BusConnection
}

export class LaunchNode extends Node<LaunchStep> {
  private readonly duty: LaunchDuty

  constructor({ db, ...parts }: LaunchNodeParts, repository: NodeRepository) {
    super(LAUNCH_NODE.kind, { repository, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs })
    this.duty = new LaunchDuty(LAUNCH_BUS, { actor: this.actor, cards: () => this.supply.cards, delayOn: (lease, reason, until) => this.delayOn(lease, reason, until) }, { ...parts, launches: LAUNCH_BUS.launches(db) }, [new StoredProcessTable(machineProcesses(), undefined, Date.now), Date.now])
    this.declare(LAUNCH_NODE)
  }

  stopOverdue(): number[] {
    return this.duty.stopOverdue()
  }

  protected override passDuty(): void {
    return this.duty.passDuty()
  }

  expireUnstartedLeases(): string[] {
    return this.duty.expireUnstartedLeases()
  }

  nextCard(ending: StartedCard, cardId: number): ReturnType<LaunchDuty['nextCard']> {
    return this.duty.nextCard(ending, cardId)
  }

  protected override executes(): boolean {
    return this.duty.executes()
  }

  protected override leaseOrder(): ReturnType<LaunchDuty['leaseOrder']> {
    return this.duty.leaseOrder()
  }

  protected candidates(): QueuedLaunch[] {
    return this.duty.candidates()
  }

  protected override derivedCandidates(): QueuedLaunch[] {
    return this.duty.derivedCandidates()
  }

  protected handle(lease: BusLease): LaunchStep {
    return this.duty.handle(lease)
  }

  protected override stepLine(step: LaunchStep): string | null {
    return this.duty.stepLine(step) ?? super.stepLine(step)
  }
}

const TASK_START_SCRIPT = 'task:start'
export const HEADER_FILE = path.join(import.meta.dirname, '..', '..', '..', FACTORY_RUNTIME.shiftHeader)

export function publishedTreePr(repo: string, installed: string | null): string {
  if (installed === null)
    return treePrCommand(repo)
  return builtTreePr(path.join(installed, BUILD_DIR, `${TREE_PR_ENTRY}${BUILT_MODULE}`))
}

export function taskStartCommand(installed: string | null): { file: string, args: string[] } {
  if (installed === null)
    return { file: 'pnpm', args: ['--silent', TASK_START_SCRIPT] }
  return { file: process.execPath, args: [builtEntryOf(installed, TASK_START_SCRIPT)] }
}

export function launchPlaces(home: string, repo: string, busPath: string = machineBusPath(home), installed: string | null = installedPackage()): StarterPlaces {
  return {
    launchDir: launchDirOf(home, busPath),
    treePr: publishedTreePr(repo, installed),
  }
}

export interface LaunchRun {
  busPath: string
  client: SessionMeter
  starter: CardStarter
  ladder?: CardStarter
  continuer?: SessionContinuer
  taking?: ShiftCardStarter
  session: string
  pause: (ms: number) => Promise<unknown>
  isolation: IsolationReader
  clientRefusal?: LaunchClientRefusal
  launchDir: string
  treePr?: string
  treeOrigin?: (worktree: string) => TreeOrigin | null
  filler?: (db: BusConnection) => SlotFiller
}

export function runWithdrawLegacy(busPath: string, clock: () => Date): number {
  const db = LAUNCH_BUS.open(busPath)
  try {
    const keys = withdrawLegacyLaunchTasks(LAUNCH_BUS.launches(db), clock().toISOString())
    for (const key of keys)
      console.log(`${PREFIX}${key}: withdrawn (${LEGACY_REASON}); nothing started`)
    console.log(`${PREFIX}${keys.length} withdrawn`)
    return 0
  }
  finally {
    db.close()
  }
}

export function hasCommitsAhead(card: StartedCard): boolean {
  try {
    return Number(processGit.read(card.worktree, ['rev-list', '--count', `${card.base}..HEAD`]).trim()) > 0
  }
  catch {
    return true
  }
}

export function reportWrittenSince(launchDir: string, start: SessionStart): boolean {
  const since = Date.parse(start.ts)
  return [`report-${start.cardId}.md`, `report-${start.cardId}-brief.md`].some((file) => {
    const report = path.join(launchDir, file)
    return existsSync(report) && statSync(report).mtimeMs >= since
  })
}

export function sessionLeftAResult(launchDir: string): (card: StartedCard, start: SessionStart) => boolean {
  return (card, start) => reportWrittenSince(launchDir, start) || hasCommitsAhead(card)
}

const CHANGESET_DIR = '.changeset/'

export function owesEditMap(card: StartedCard): boolean {
  try {
    return !hasCommitsAhead(card) && gitChangedPaths(card.worktree).every(changed => changed === treeReportPath('') || changed.startsWith(CHANGESET_DIR))
  }
  catch {
    return false
  }
}

export function handoffWrittenSince(launchDir: string): (card: StartedCard, start: SessionStart) => boolean {
  return (card, start) => {
    const report = path.join(launchDir, `report-${start.cardId}.md`)
    return existsSync(report) && statSync(report).mtimeMs >= Date.parse(start.ts) && continuationRefusal(readFileSync(report, 'utf8'), owesEditMap(card)) === null
  }
}

const TREE_DIFF_MAX_BUFFER = 64 * 1024 * 1024

function treeDiffOf(card: StartedCard): string {
  try {
    const changed = gitChangedPaths(card.worktree).join('\n')
    const diff = processGit.readBytes(card.worktree, ['diff', card.base], TREE_DIFF_MAX_BUFFER).toString('utf8')
    return `${changed}\n\n${diff}`
  }
  catch (error) {
    return `the tree diff cannot be read: ${messageOf(error)}`
  }
}

type SessionMeter = Pick<ClientAdapter, 'measure'>

function measuresOf(client: SessionMeter, card: StartedCard): SessionMeasures {
  return client.measure({ session: card.session, cwd: card.worktree, env: process.env })
}

export function handoffBuilder(launchDir: string, client: SessionMeter): (card: StartedCard, start: SessionStart, body: string | null) => void {
  return (card, start, body) => {
    const saved = reportPath(launchDir, String(start.cardId))
    const report = existsSync(saved) ? readFileSync(saved, 'utf8') : null
    mkdirSync(path.dirname(saved), { recursive: true })
    writeFileSync(saved, builtHandoff({ cardId: start.cardId, session: card.session, report, diff: treeDiffOf(card), body, steps: measuredOr(measuresOf(client, card).lastSteps, null), owesEditMap: owesEditMap(card) }))
  }
}

export function reportSince(launchDir: string): (start: SessionStart) => string | null {
  return (start) => {
    const report = reportPath(launchDir, String(start.cardId))
    return reportWrittenSince(launchDir, start) && existsSync(report) ? readFileSync(report, 'utf8') : null
  }
}

export function reportCollector(launchDir: string): (card: StartedCard, start: SessionStart) => string | null {
  return (card, start) => {
    const collection = collectReport(LAUNCH_BUS, card.worktree, reportPath(launchDir, String(start.cardId)))
    if (collection.kind === 'collected' || (collection.kind === 'absent' && reportWrittenSince(launchDir, start)))
      return null
    return missingReportDetail(start.cardId, collection, recordedExitCode(launchDir, start.cardId, Date.parse(start.ts)))
  }
}

export function eddiesWarned(card: StartedCard): boolean {
  const journal = eddiesJournalPath(card.worktree)
  return existsSync(journal) && eddiesEvidence(readFileSync(journal, 'utf8'), card.session).warned
}

function launcherWaitsOn(db: BusConnection, actor: string): LauncherWaits {
  return ask => void LAUNCH_BUS.openOwnerWait(db, closedWaitIds(db), new Date().toISOString(), actor, { ...ask, lift: ask.lift })
}

function collectedWithLauncherWait(launchDir: string, waits: LauncherWaits): ReturnType<typeof reportCollector> {
  const collected = reportCollector(launchDir)
  return (card, start) => {
    openNotedLauncherWait(launchDir, start.cardId, waits)
    return collected(card, start)
  }
}

function startedCardPublisher(treePr: string, launchDir: string, env: NodeJS.ProcessEnv, waits: LauncherWaits): (card: StartedCard, start: SessionStart) => void {
  const publish = treePrPublisher(treePr, launchDir, env, waits)
  return (card, start) => publish(card.worktree, start.cardId)
}

export function reportResultLine(launchDir: string): (start: SessionStart) => string | null {
  return (start) => {
    const report = path.join(launchDir, `report-${start.cardId}.md`)
    if (!reportWrittenSince(launchDir, start) || !existsSync(report))
      return null
    return readFileSync(report, 'utf8').split('\n').find(line => line.startsWith('result: ')) ?? null
  }
}

export interface TakingParts {
  starter: CardStarter
  continuer: SessionContinuer | undefined
}

export function takingParts(run: Pick<LaunchRun, 'starter' | 'continuer' | 'taking'>, nextCard: NextCardOf): TakingParts {
  const taking = run.taking === undefined ? null : new SessionTaking(run.taking, nextCard, Date.now)
  return { starter: taking ?? run.starter, continuer: taking ?? run.continuer }
}

export function shiftLaunchRun(starter: ShiftCardStarter, run: Omit<LaunchRun, 'starter' | 'continuer' | 'taking'>): LaunchRun {
  return { ...run, starter, continuer: starter, taking: starter }
}

export interface LaunchNodeBuilder {
  build: (db: BusConnection, mode: DetectionMode, repository: NodeRepository) => LaunchNode
  built: () => LaunchNode | undefined
}

export function launchNodeBuilder(run: LaunchRun, over: Partial<Omit<LaunchNodeParts, 'db' | 'mode' | 'starter' | 'continuer'>> = {}): LaunchNodeBuilder {
  let node: LaunchNode | undefined
  const { starter, continuer } = takingParts(run, (ending, cardId) => node?.nextCard(ending, cardId) ?? null)
  const build = (db: BusConnection, mode: DetectionMode, repository: NodeRepository): LaunchNode => {
    const waits = launcherWaitsOn(db, `worker:launch:${run.session}`)
    node = new LaunchNode({ ...nodeLiveness(), db, starter, ladder: run.ladder, thermal: HOST_THERMAL, filler: run.filler?.(db), clock: () => new Date(), session: run.session, mode, env: process.env, isolation: run.isolation, clientRefusal: run.clientRefusal, resulted: sessionLeftAResult(run.launchDir), endedWith: reportResultLine(run.launchDir), handedOff: handoffWrittenSince(run.launchDir), reportOf: reportSince(run.launchDir), collected: collectedWithLauncherWait(run.launchDir, waits), warned: eddiesWarned, atContextLine: card => reachedContextLine(card.worktree, card.session), spendStopped: card => stoppedOnSpend(card.worktree, card.session), usageLimitedUntil: card => usageLimitResetOf(measuresOf(run.client, card).usageLimit), buildHandoff: handoffBuilder(run.launchDir, run.client), greenGate: (card, start) => greenGateOfCard(card.worktree, start.cardId, checkCatalogsOf(LAUNCH_BUS), run.busPath), ...(run.treePr === undefined ? {} : { publish: startedCardPublisher(run.treePr, run.launchDir, process.env, waits), committed: (card: StartedCard) => treeHoldsACommit(card.worktree, card.base) }), continuer, prompts: promptsDirOf(run.busPath), ...(run.treeOrigin === undefined ? {} : { treeOrigin: run.treeOrigin }), ...over }, repository)
    return node
  }
  return { build, built: () => node }
}

export async function runLaunchWorker(argv: string[], run: LaunchRun): Promise<number> {
  if (argv.includes(WITHDRAW_LEGACY_FLAG))
    return runWithdrawLegacy(run.busPath, () => new Date())
  const { build } = launchNodeBuilder(run)
  return LAUNCH_BUS.runNode(argv, 'launch', run.busPath, build, { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
}

export const CARD_TEXT_HEADING = 'The card text this session runs on:'

export function continuedOnCardText(task: ShiftTask, bodyOf: CardBodyReader): ShiftTask {
  if (!task.body.startsWith(CONTINUE_PROMPT))
    return task
  const text = bodyOf(task.card.id)
  const parsed = text === null ? null : parseParkingFile(`${task.card.id}.md`, text)
  if (parsed?.kind !== 'parked')
    return task
  return { ...task, body: `${task.body}\n\n${CARD_TEXT_HEADING}\n\n${parsed.parked.task.body}` }
}

export class CutTreeOrigins {
  private readonly byTree = new Map<string, TreeOrigin>()

  note(worktree: string, taskStartOutput: string): void {
    const origin = treeOriginIn(taskStartOutput)
    if (origin !== null)
      this.byTree.set(worktree, origin)
  }

  readonly take = (worktree: string): TreeOrigin | null => {
    const origin = this.byTree.get(worktree) ?? null
    this.byTree.delete(worktree)
    return origin
  }
}

export function realStarterPorts(client: ClientAdapter, repo: string, env: NodeJS.ProcessEnv, header: string, uuid: () => string, bodyOf: CardBodyReader = () => null, cardSessions: (cardId: number) => string[] = () => [], installed: string | null = installedPackage(), busPath: string = busPathOf(env, os.homedir(), repo), prepare: TreePreparer = prepareTree, origins: CutTreeOrigins = new CutTreeOrigins(), decisionsOf: (cardId: number) => string[] = () => [], programs: Programs = processPrograms): StarterPorts {
  const taskStart = taskStartCommand(installed)
  const table = new StoredProcessTable(machineProcesses())
  return {
    client,
    fence: sessionFence(),
    read: bodyOf,
    cut: (task) => {
      const output = outputOf(taskStart.file, [...taskStart.args, task.branch, '--card', task.card.line], { cwd: repo, env: { ...env, [WINDOW_VARIABLE]: '', [LOOP_PID_VARIABLE]: '', [EXIT_REQUEST_VARIABLE]: '' } }, programs)
      const worktree = LAUNCH_BUS.cardTree(env, busPath, String(task.card.id))
      origins.note(worktree, output)
      return worktree
    },
    base: worktree => processGit.read(worktree, ['rev-parse', 'HEAD']).trim(),
    spawnDetached: (detached) => {
      const unprepared = readyForSession(detached.cwd, prepare)
      if (unprepared !== null)
        console.error(`${PREFIX}card session in ${detached.cwd}: ${unprepared}`)
      return spawnDetached(detached, programs)
    },
    pgidOf: pid => psPgid(pid, table),
    identityOf: pid => psIdentity(pid, table),
    kill: killQuietly,
    uuid,
    envOf: (cardId, stamp) => ({ ...sessionEnv(client, env, cardId, cardSessionOverlay(client, repo, env, cardSizeIn(bodyOf(cardId)))), ...launchSessionEnv(cardId, stamp), ...HTTPS_ORIGIN_ENV }),
    prompt: (task, places) => renderPrompt(header, withCardDecisions(continuedOnCardText(task, bodyOf), decisionsOf(task.card.id)), places),
    changedPaths: gitChangedPaths,
    readReport: file => existsSync(file) ? sessionWrittenPart(readFileSync(file, 'utf8')) : null,
    cardSessions,
    readTranscript: (worktree, session) => client.transcripts.text({ env, cwd: worktree, session }),
    treeFile: readTreeFile,
    carry: (session, from, to) => client.transcripts.carry(env, session, from, to),
  }
}

export function readTreeFile(file: string): TreeFile | null {
  try {
    return { content: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs }
  }
  catch {
    return null
  }
}

export function busCardSessions(busPath: string): (cardId: number) => string[] {
  return (cardId) => {
    if (!existsSync(busPath))
      return []
    const db = LAUNCH_BUS.openReadOnly(busPath)
    try {
      return [...new Set(cardSessionsIn(LAUNCH_BUS, db, cardId))]
    }
    finally {
      db.close()
    }
  }
}

export function admissionIn(db: BusConnection, cardId: number): Record<string, unknown> | null {
  const body = cardReadsOf(db, LAUNCH_BUS.cardReads(db)).admittedBodyOf(cardId)
  if (body === null)
    return null
  const admitted = LAUNCH_BUS.events(db, { ids: [body.admission_event_id], card: cardId, types: [CARD_ADMITTED] })[0]
  return admitted?.data ?? null
}

export function busAdmission(busPath: string): (cardId: number) => Record<string, unknown> | null {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = LAUNCH_BUS.openReadOnly(busPath)
    try {
      return admissionIn(db, cardId)
    }
    finally {
      db.close()
    }
  }
}

export function busStarterPorts(client: ClientAdapter, busPath: string, repo: string, env: NodeJS.ProcessEnv, header: string, uuid: () => string, origins?: CutTreeOrigins): StarterPorts {
  return { ...realStarterPorts(client, repo, env, header, uuid, cardBodiesAt(busPath), busCardSessions(busPath), installedPackage(), busPath, prepareTree, origins, busCardDecisions(LAUNCH_BUS.openReadOnly, busPath, (db, cardId, now) => cardDecisionLines(rulesOf(db).decisions, cardId, now))), admissionOf: busAdmission(busPath) }
}

export function repoHandoffEnv(env: NodeJS.ProcessEnv, repo: string, home: string = os.homedir()): NodeJS.ProcessEnv {
  return { ...env, [HANDOFF_DIR_VARIABLE]: handoffDirOf(env, home, repo) }
}

export function repoLadderSteps(repo: string, env: NodeJS.ProcessEnv, busPath: string, home: string = os.homedir()): LadderSteps {
  return handoffLadderSteps(handoffDirOf(env, home, repo), repo, env, busPath)
}

export function handoffLadderSteps(handoffDir: string, repo: string, env: NodeJS.ProcessEnv, busPath: string): LadderSteps {
  const readIfThere = (file: string): string | null => existsSync(file) ? readFileSync(file, 'utf8') : null
  return {
    stepOf: task => ladderStep({ journal: LAUNCH_BUS.ghostLinesText(busPath), brief: readIfThere(briefPathOf(handoffDir, task.card)) }, task.card),
    tree: (task) => {
      const tree = LAUNCH_BUS.cardTree(env, busPath, String(task.card.id))
      return existsSync(tree) ? tree : null
    },
    brief: task => briefPathOf(handoffDir, task.card),
    tasksFile: (task) => {
      const file = tasksFilePathOf(handoffDir, task.card)
      const text = tasksFileText(task.card, { repo, handoffDir, brief: briefPathOf(handoffDir, task.card) })
      if (existsSync(file)) {
        if (readFileSync(file, 'utf8') !== text)
          throw new Error(`${file} exists and holds another tasks file; nothing launched`)
        return file
      }
      mkdirSync(handoffDir, { recursive: true })
      writeFileSync(file, text)
      return file
    },
    body: (task, step, client) => {
      const brief = briefPathOf(handoffDir, task.card)
      return step === 'brief' ? briefBody(client, task.card, brief) : reviewBody(client, task.card, brief, reviewOf(task.touches))
    },
  }
}

export function launchIsolationCommand(claude: string): string[] {
  return cardIsolationCommand(claude)
}

const launchClient = recordedClientOfTheBus('launch')
const ladderClient = recordedClientOfTheBus('ladder')

function clientThatStarts(role: Role | undefined): ClientAdapter {
  return role === 'ladder' || (role === undefined && launchClient.refusal() !== null) ? ladderClient.opened() : launchClient.opened()
}

function launchIsolation(env: NodeJS.ProcessEnv, repo: string): IsolationReader {
  return (role) => {
    const client = clientThatStarts(role)
    return realIsolationReader(env, repo, launchIsolationCommand(clientCommand(client)), { sandbox: CARD_SESSION_SANDBOX }, confinementIn(client, role === 'ladder' ? 'ladder' : 'launch'))()
  }
}

export function launchClientRefusal(contour: StartedCard['contour']): string | null {
  if (contour === 'cheap')
    return launchClient.refusal()
  const refusal = ladderClient.refusal()
  if (refusal !== null)
    return refusal
  const client = ladderClient.opened()
  const { id, capabilities } = client
  if (!capabilities.ladder)
    return `the client ${id} does not run the ladder (capabilities.ladder)`
  return confinementIn(client, 'ladder') === 'own' ? null : `the client ${id} has no write confinement of its own, and the ladder starts no client inside the fence`
}

export function launchRunOfTheBus(busPath: string, repo: string): LaunchRun {
  const env = repoHandoffEnv(process.env, repo)
  const places = launchPlaces(os.homedir(), repo, busPath)
  const header = readFileSync(HEADER_FILE, 'utf8')
  const origins = new CutTreeOrigins()
  const portsOf = (client: ClientAdapter): StarterPorts => busStarterPorts(client, busPath, repo, env, header, randomUUID, origins)
  const starter = new ShiftCardStarter(places, portsOf(launchClient.atEachUse), env)
  const ladder = new LadderCardStarter({ ...places, repo }, portsOf(ladderClient.atEachUse), repoLadderSteps(repo, env, busPath))
  return shiftLaunchRun(starter, { busPath, client: launchClient.atEachUse, ladder, session: randomUUID(), pause: sleep, launchDir: places.launchDir, treePr: places.treePr, treeOrigin: origins.take, filler: mutationFiller(ghApi(repo), repo), isolation: launchIsolation(env, repo), clientRefusal: launchClientRefusal })
}

async function main(): Promise<number> {
  return runLaunchWorker(process.argv.slice(2), launchRunOfTheBus(defaultBusPath(), process.cwd()))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stampLogOutput(process.env, () => new Date())
  process.exitCode = await main()
}
