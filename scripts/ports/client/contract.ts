export type Role = 'launch' | 'answer' | 'review' | 'ladder' | 'ghost' | 'window'

export type RoleStamp = { role: Role, role_version: number } & ({ instruction_sha: string } | { instruction_unread: string })

export type SessionTool = 'web' | 'skills' | 'agents'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type ModelChoice = 'auto' | string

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
}

export interface ClientAdapter extends ClientIdentity {
  readonly capabilities: Capabilities
  invocation: (spec: SessionSpec) => Invocation | Refusal
  window: () => WindowCommand | Refusal
  reading: (place: SessionPlace) => SessionReading
  readBudget: (place: BudgetPlace) => ReadBudget
  models: () => ModelOffer[] | null
  modelFor: (role: Role, effort: Effort | null, wanted: ModelChoice) => ModelPick | Refusal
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

export type SessionForm = 'card' | 'headless' | 'window'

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
  cwd: string
  prompt: string
  addDirs: string[]
  pick: Pick<ModelPick, 'model'> & Partial<Pick<ModelPick, 'effort'>>
  policy: SessionPolicy
}

export interface Invocation {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
  stdin: string | null
}

export interface SessionPlace {
  session: string
  cwd: string
  stdoutPath: string | null
  stderrPath: string | null
  exitCode: number | null
}

export type BudgetPlace = Pick<SessionPlace, 'session' | 'cwd' | 'stdoutPath'>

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

export type JournalChange = { kind: 'write', content: string, at: number } | { kind: 'edit', oldString: string, newString: string, replaceAll: boolean, at: number }

export interface SessionJournal {
  end: number
  changes: ReadonlyMap<string, JournalChange[]>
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
}

export interface ReadBudget {
  startContext: number | null
  readBeforeEdit: number | null
  model?: string
  spent?: number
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

export function readGauges(read: () => Pick<ReadBudget, 'model' | 'spent'>): ReportedGauges {
  try {
    return reportedGauges(read())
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
}
