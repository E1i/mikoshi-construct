export type Role = 'launch' | 'answer' | 'review' | 'ladder' | 'ghost' | 'window'

export type RoleStamp = { role: Role, role_version: number } & ({ instruction_sha: string } | { instruction_unread: string })

export type SessionTool = 'web' | 'skills' | 'agents'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type ModelChoice = 'auto' | string

export const CLIENT_DEFAULT = 'client-default'

export type Strength = typeof CLIENT_DEFAULT | 'light' | 'standard' | 'strong'

export interface ConfiguredModel {
  name: string
  from: 'review-setting' | 'client-record'
}

export interface ModelAsk {
  strength: Strength
  effort: Effort | null
  configured: ConfiguredModel | null
}

export interface AskedModel {
  asked_model: string
  asked_effort: string
}

export type SessionStamp = RoleStamp & Partial<AskedModel>

export interface ModelPick {
  model: string | null
  effort: Effort | null
}

export interface Refusal {
  kind: 'refused'
  reason: string
}

export interface WindowCommand {
  variable: string
  command: (env: NodeJS.ProcessEnv) => string
}

export type RoleTextName = 'probe-skill' | 'brief-agent' | 'scan-agent' | 'review-agent'

export interface ClientIdentity {
  readonly id: string
  readonly envPrefixes: readonly string[]
  ownSession: (env: NodeJS.ProcessEnv) => string | null
  projectRoot: (env: NodeJS.ProcessEnv) => string | null
  isHeadless: (env: NodeJS.ProcessEnv) => boolean
}

export interface WakeWords {
  schedule: string
  watch: string
}

export interface WindowTurns {
  resumes: boolean
  subagents: boolean
}

export interface SessionServer {
  name: string
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
}

export interface ClientAdapter extends ClientIdentity {
  readonly capabilities: Capabilities
  invocation: (spec: SessionSpec) => Invocation | Refusal
  confinement: (policy: SessionPolicy) => Confinement
  window: (pick?: ModelPick) => WindowCommand | Refusal
  readonly windowTurns?: WindowTurns
  readonly wakeWords: WakeWords | null
  reading: (place: SessionPlace) => SessionReading
  readonly streamedCommand?: (line: string) => StreamedCommand | null
  measure: (place: MeasurePlace) => SessionMeasures
  transcripts: ClientTranscripts
  models: () => ModelOffer[] | null
  modelFor: (ask: ModelAsk) => ModelPick | Refusal
  readonly recordedModel?: ModelChoice
  processes: ClientProcesses
  compactionOverlay: (root: string, base: NodeJS.ProcessEnv, size: string | null) => NodeJS.ProcessEnv
  roleText: (name: RoleTextName) => string | Refusal
}

export type RoleTexts = Pick<ClientAdapter, 'roleText'>

export function roleTextPath(client: RoleTexts, name: RoleTextName): string {
  const place = client.roleText(name)
  if (typeof place !== 'string')
    throw new Error(place.reason)
  return place
}

export type SessionForm = 'card' | 'headless' | 'window' | 'turn'

export interface SessionRights {
  form: SessionForm
  profile: 'sandboxed' | 'client-default'
  mcpOff: boolean
  narrowedTools: boolean
  userInstructions: boolean
  resumable: boolean
  secondClientProbe: boolean
}

export interface SessionPolicy extends SessionRights {
  writesTree: boolean
  gateCommands: string[]
  writePaths: string[]
  tools?: readonly SessionTool[]
}

export interface SessionSpec {
  kind: 'start' | 'resume'
  role: Role
  session: string
  clientSession?: string | null
  cwd: string
  prompt: string
  addDirs: string[]
  pick: Pick<ModelPick, 'model'> & Partial<Pick<ModelPick, 'effort'>>
  policy: SessionPolicy
  server?: SessionServer
}

export type Confinement = 'own' | 'fence'

export interface FenceNeeds {
  home: string
  hosts: readonly string[]
  silentMs?: number
}

export const CLIENT_SILENT_MS = 30 * 60_000

export const FENCE_STARTS_THE_CLIENT = '[fence] the client starts here'

export const FENCE_ENDED_A_SILENT_CLIENT = '[fence] the client printed nothing for the time it may be silent and was ended'

export interface Invocation {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
  stdin: string | null
  fenceNeeds?: FenceNeeds
}

export interface SessionPlace {
  session: string
  cwd: string
  stdoutPath: string | null
  stdoutFrom?: number
  stdoutTo?: number
  stderrPath: string | null
  exitCode: number | null
}

export interface TranscriptPlace {
  session: string
  cwd: string
  env: NodeJS.ProcessEnv
}

export interface AgentStart {
  type: string | null
  at: string | null
}

export interface MeasurePlace extends TranscriptPlace {
  agents?: ReadonlyMap<string, AgentStart>
}

export interface Unmeasured {
  unmeasured: string
}

export type Measured<T> = T | Unmeasured

export const NO_TRANSCRIPT = 'no-transcript'

export function isUnmeasured(value: unknown): value is Unmeasured {
  return typeof value === 'object' && value !== null && 'unmeasured' in value
}

export function measuredOr<T, F>(value: Measured<T>, otherwise: F): T | F {
  return isUnmeasured(value) ? otherwise : value
}

export function unmeasuredNote(what: string, value: unknown): string {
  return isUnmeasured(value) ? `; ${what} is not measured: ${value.unmeasured}` : ''
}

export interface Usage {
  input: number
  cached: number
  cacheWrite: number
  output: number
  reasoning: number
}

export interface Denial {
  tool: string
  path: string | null
  command: string | null
  text: string
}

export interface ToolUse {
  kind: 'write' | 'exec' | 'other'
  command: string | null
  path: string | null
}

export interface StreamedCommand {
  id: string
  command: string
  ended: { failed: boolean, output: string } | null
}

export type JournalChange = { kind: 'write', content: string, at: number } | { kind: 'edit', oldString: string, newString: string, replaceAll: boolean, at: number }

export interface CommandRun {
  startedAt: number
  endedAt: number
}

export interface SessionJournal {
  start: number
  end: number
  changes: ReadonlyMap<string, JournalChange[]>
  commandRuns: readonly CommandRun[]
}

export interface SessionReading {
  end: 'completed' | 'failed' | 'missing'
  failure: string | null
  usage: Usage | null
  costUsd: number | null
  turns: number | null
  durationMs: number | null
  model: string | null
  denials: Denial[] | null
  toolUses: ToolUse[]
  journal: SessionJournal | 'unreadable'
  lastSteps: string[] | null
  contextTokens: number | null
  clientSession: string | null
  resultText: string | null
  reportedUsage: unknown | null
  usageLimit?: UsageLimit
  mayBeTriedAgain?: true
}

export interface TokenCounters {
  input: number
  cache_write: number
  cache_read: number
}

export interface MeasuredSubagent {
  name: string
  context: Measured<number>
  spent: Measured<number>
  at: string
}

export const CRAWLER_STATES = { crawling: 'CRAWLING', idle: 'IDLE' } as const

export type CrawlerState = typeof CRAWLER_STATES[keyof typeof CRAWLER_STATES]

export interface WindowCrawler {
  id: string
  kind: string
  description: string | null
  started_at: string | null
  state: CrawlerState
  ctx: Measured<number>
  spent: Measured<number>
}

export type UsageLimit = { kind: 'not-reached' } | { kind: 'reached', resetsAt: Measured<string> }

export const USAGE_LIMIT = 'usage-limit'

export const UNDATED_LIMIT_RECHECK_MS = 60 * 60_000

export function undatedLimitRecheckAt(now: Date): string {
  return new Date(now.getTime() + UNDATED_LIMIT_RECHECK_MS).toISOString()
}

export const DROPPED_CONNECTION = 'dropped-connection'

const NO_TIME_NAMED: Unmeasured = { unmeasured: 'a dropped connection names no time to come back' }

export class UsageLimitReached extends Error {
  constructor(session: string, said: string | null, private readonly resetsAt: Measured<string>, ended = `${USAGE_LIMIT}: session ${session} ended on the usage limit of its account`) {
    super(`${ended}: ${said ?? 'the client gave no text'}`)
  }

  waitUntil(now: Date): string {
    return isUnmeasured(this.resetsAt) || Date.parse(this.resetsAt) <= now.getTime() ? undatedLimitRecheckAt(now) : this.resetsAt
  }
}

export function usageLimitReachedIn(session: string, { usageLimit, failure }: Pick<SessionReading, 'usageLimit' | 'failure'>): UsageLimitReached | null {
  return usageLimit?.kind === 'reached' ? new UsageLimitReached(session, failure, usageLimit.resetsAt) : null
}

export class ConnectionDropped extends UsageLimitReached {
  constructor(session: string, said: string | null) {
    super(session, said, NO_TIME_NAMED, `${DROPPED_CONNECTION}: session ${session} lost its connection`)
  }
}

export function waitWithNoFailureIn(session: string, reading: SessionReading): UsageLimitReached | null {
  return usageLimitReachedIn(session, reading) ?? (reading.mayBeTriedAgain ? new ConnectionDropped(session, reading.failure) : null)
}

export interface SessionMeasures {
  startedAt: Measured<string>
  firstReply: Measured<TokenCounters>
  lastReply: Measured<TokenCounters>
  context: Measured<number>
  contextSource: Measured<string>
  startContext: Measured<number>
  readBeforeEdit: Measured<number>
  model: Measured<string>
  spend: Measured<number>
  spendBasis: Measured<string>
  subagents: Measured<MeasuredSubagent[]>
  crawlers: Measured<WindowCrawler[]>
  skills: Measured<string[]>
  stoppedTasks: Measured<ReadonlySet<string>>
  lastSteps: Measured<string[]>
  usageLimit: Measured<UsageLimit>
  ownerMessages: Measured<number>
}

export interface ClientTranscripts {
  exists: (place: TranscriptPlace) => boolean
  text: (place: TranscriptPlace) => string | null
  carry: (env: NodeJS.ProcessEnv, session: string, from: string, to: string) => boolean
  startOverhead: (text: string | null) => Measured<number>
  journal: (text: string, cwd: string) => Measured<SessionJournal>
}

export const GAUGE_UNREAD = 'unread'

export interface ReportedGauges {
  model: string
  spent: number | typeof GAUGE_UNREAD
}

export const UNREAD_GAUGES: ReportedGauges = { model: GAUGE_UNREAD, spent: GAUGE_UNREAD }

export function isUnread(value: unknown): value is typeof GAUGE_UNREAD {
  return value === GAUGE_UNREAD
}

function reportedSpent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function reportedModel(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' && !isUnread(value) ? value : null
}

export function reportedGauges(reading: { model?: unknown, spent?: unknown }): ReportedGauges {
  return { model: reportedModel(reading.model) ?? GAUGE_UNREAD, spent: reportedSpent(reading.spent) ?? GAUGE_UNREAD }
}

export function readGauges(read: () => Pick<SessionMeasures, 'model' | 'spend'>): ReportedGauges {
  try {
    const { model, spend } = read()
    return reportedGauges({ model, spent: spend })
  }
  catch {
    return { ...UNREAD_GAUGES }
  }
}

export interface ModelOffer {
  id: string
  efforts: Effort[]
  contextWindow: number | null
  recommendedFor: Role[]
}

export interface ClientGuarantees {
  allowlist: boolean
  writeConfinement: boolean
  mcpOff: boolean
  toolNarrowing: boolean
  guardFailsClosed: boolean
}

export interface Capabilities {
  identity: 'assigned' | 'reported'
  ladder: boolean
  readOnlyVerdict?: 'last-message'
  usageAfterResume?: 'total-of-the-thread'
  reports: {
    cost: boolean
    turns: boolean
    model: boolean
    denials: boolean
    journal: boolean
  }
  guarantees: ClientGuarantees
}

export type ProcessCwds = { kind: 'listed', cwds: string[] } | { kind: 'unreadable', why: string }

export interface ClientProcesses {
  isClient: (argv: string) => boolean
  sessionMarker: (session: string) => string | null
  processNames: readonly string[]
  isolationCommand: () => string[]
  cardIsolationCommand: () => string[]
}
