import type { CostReading, CostSource, Runtime } from './source.js'
import type { RunDecomposition, StepAgent } from './steps.js'
import type { Usage, WorkflowRun } from './usage.js'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { claudeProjectsDirUnder, projectKey } from '../../client-record.js'
import { stepsOf } from './steps.js'
import { add, emptyUsage, PRICE_RELATIVE_TO_INPUT, tokensWithoutCacheReads } from './usage.js'

interface SessionLine {
  requestId?: string
  timestamp?: string
  message?: {
    id?: string
    role?: string
    model?: string
    usage?: {
      input_tokens?: number
      cache_creation_input_tokens?: number
      cache_read_input_tokens?: number
      output_tokens?: number
    }
  }
}

export { projectKey }

export function claudeProjectsDir(): string {
  return claudeProjectsDirUnder(homedir())
}

export interface AgentRecord {
  usage: Usage
  first: string | null
  last: string | null
}

interface AgentMeta {
  description?: string
  agentType?: string
  workflowPhase?: string
}

interface ModelPrice {
  input: number
  cacheReadRatio?: number
  longPrompt?: { above: number, input: number }
}

const DOLLARS_PER_MILLION_TOKENS: ReadonlyMap<string, ModelPrice> = new Map(Object.entries({
  'claude-fable-5-2': { input: 8, cacheReadRatio: 0.025 },
  'claude-mythos-5-2': { input: 8, cacheReadRatio: 0.025 },
  'claude-fable-5-1': { input: 10, cacheReadRatio: 0.025 },
  'claude-mythos-5-1': { input: 10, cacheReadRatio: 0.025 },
  'claude-fable-5': { input: 10 },
  'claude-mythos-5': { input: 10 },
  'claude-opus-5-6': { input: 4, cacheReadRatio: 0.05 },
  'claude-opus-5-5': { input: 4, cacheReadRatio: 0.05 },
  'claude-opus-5': { input: 5 },
  'claude-opus-4-8': { input: 5 },
  'claude-opus-4-7': { input: 5 },
  'claude-opus-4-6': { input: 5 },
  'claude-opus-4-5': { input: 5 },
  'claude-opus-4-1': { input: 15 },
  'claude-opus-4': { input: 15 },
  'claude-sonnet-5-6': { input: 2, cacheReadRatio: 0.05 },
  'claude-sonnet-5-5': { input: 2, cacheReadRatio: 0.05 },
  'claude-sonnet-5': { input: 2 },
  'claude-sonnet-4-6': { input: 3 },
  'claude-sonnet-4-5': { input: 3 },
  'claude-sonnet-4': { input: 3 },
  'claude-haiku-5-5': { input: 0.1, longPrompt: { above: 100_000, input: 0.5 } },
  'claude-haiku-4-5': { input: 1 },
}))

const TOKENS_PER_PRICE = 1_000_000
const MODEL_DATE = /-\d{8}$/
const UNNAMED_MODEL = 'unnamed'
const MILLISECONDS_PER_SECOND = 1000

interface ModelTokens {
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
}

export interface ModelCost extends ModelTokens {
  model: string
  dollars: number | null
}

export interface AgentCost {
  seconds: number | null
  tokens: number
  models: ModelCost[]
  dollars: number | null
  unpriced: string[]
}

function sessionLines(file: string): SessionLine[] {
  return readFileSync(file, 'utf8').split('\n').filter(line => line.startsWith('{')).flatMap((line) => {
    try {
      return [JSON.parse(line) as SessionLine]
    }
    catch {
      return []
    }
  })
}

function dollarsOf(model: string, tokens: ModelTokens): number | null {
  const price = DOLLARS_PER_MILLION_TOKENS.get(model.replace(MODEL_DATE, ''))
  if (price === undefined)
    return null
  const { input, cacheReadRatio = PRICE_RELATIVE_TO_INPUT.cacheRead, longPrompt } = price
  const prompt = tokens.input + tokens.cacheWrite + tokens.cacheRead
  const inputPrice = longPrompt !== undefined && prompt > longPrompt.above ? longPrompt.input : input
  const inputTokens = tokens.input + tokens.cacheWrite * PRICE_RELATIVE_TO_INPUT.cacheWrite + tokens.cacheRead * cacheReadRatio + tokens.output * PRICE_RELATIVE_TO_INPUT.output
  return inputTokens * inputPrice / TOKENS_PER_PRICE
}

function sumOfKnown(values: (number | null)[]): number | null {
  return values.reduce<number | null>((sum, value) => sum === null || value === null ? null : sum + value, 0)
}

function secondsOf(lines: SessionLine[]): number | null {
  const stamps = lines.flatMap(line => typeof line.timestamp === 'string' ? [Date.parse(line.timestamp)] : []).filter(Number.isFinite).sort((a, b) => a - b)
  const first = stamps.at(0)
  const last = stamps.at(-1)
  return first === undefined || last === undefined ? null : (last - first) / MILLISECONDS_PER_SECOND
}

function answerKey({ requestId, message }: SessionLine): string | null {
  if (message?.id != null)
    return `message:${message.id}`
  return requestId == null ? null : `request:${requestId}`
}

function answerTokens(lines: SessionLine[]): { model: string, tokens: ModelTokens }[] {
  const counted = new Set<string>()
  return lines.flatMap((line) => {
    const { message } = line
    if (message?.role !== 'assistant' || message.usage == null)
      return []
    const key = answerKey(line)
    if (key != null && counted.has(key))
      return []
    if (key != null)
      counted.add(key)
    const { usage } = message
    const tokens = { input: usage.input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 }
    return Object.values(tokens).some(count => count > 0) ? [{ model: message.model ?? UNNAMED_MODEL, tokens }] : []
  })
}

export function labelledAgentCost(index: Map<string, string[]>, label: string): AgentCost | null {
  const transcripts = (index.get(label) ?? []).map(sessionLines)
  if (transcripts.length === 0)
    return null
  const perModel = new Map<string, ModelCost>()
  for (const { model, tokens } of transcripts.flatMap(answerTokens)) {
    const sum = perModel.get(model) ?? { model, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, dollars: 0 }
    perModel.set(model, { model, input: sum.input + tokens.input, cacheWrite: sum.cacheWrite + tokens.cacheWrite, cacheRead: sum.cacheRead + tokens.cacheRead, output: sum.output + tokens.output, dollars: sumOfKnown([sum.dollars, dollarsOf(model, tokens)]) })
  }
  const models = [...perModel.values()]
  return {
    seconds: sumOfKnown(transcripts.map(secondsOf)),
    tokens: models.reduce((sum, { input, cacheWrite, output }) => sum + input + cacheWrite + output, 0),
    models,
    dollars: sumOfKnown(models.map(({ dollars }) => dollars)),
    unpriced: models.filter(({ dollars }) => dollars === null).map(({ model }) => model),
  }
}

export function readAgentRecord(file: string): AgentRecord {
  const totals = emptyUsage()
  const counted = new Set<string>()
  const stamps: string[] = []
  for (const entry of sessionLines(file)) {
    if (typeof entry.timestamp === 'string')
      stamps.push(entry.timestamp)
    const message = entry.message
    if (message?.role !== 'assistant' || message.usage == null)
      continue
    if (entry.requestId != null) {
      if (counted.has(entry.requestId))
        continue
      counted.add(entry.requestId)
    }
    totals.calls += 1
    totals.input += message.usage.input_tokens ?? 0
    totals.cacheWrite += message.usage.cache_creation_input_tokens ?? 0
    totals.cacheRead += message.usage.cache_read_input_tokens ?? 0
    totals.output += message.usage.output_tokens ?? 0
    if (message.model != null && !totals.models.includes(message.model))
      totals.models.push(message.model)
  }
  const ordered = stamps.sort((a, b) => Date.parse(a) - Date.parse(b))
  return { usage: totals, first: ordered[0] ?? null, last: ordered.at(-1) ?? null }
}

function directories(parent: string): string[] {
  if (!existsSync(parent))
    return []
  return readdirSync(parent).map(name => path.join(parent, name)).filter(entry => statSync(entry).isDirectory())
}

function workflowsDir(sessionDir: string): string {
  return path.join(sessionDir, 'subagents', 'workflows')
}

function collectRuns(sessionDir: string): WorkflowRun[] {
  return directories(workflowsDir(sessionDir)).map(dir => runOf(sessionDir, dir))
}

function agentsIn(dir: string): StepAgent[] {
  return readdirSync(dir)
    .filter(file => file.startsWith('agent-') && file.endsWith('.jsonl'))
    .map((file) => {
      const meta = metaOf(path.join(dir, file))
      return { label: meta.description ?? path.basename(file), type: meta.agentType ?? '?', phase: meta.workflowPhase ?? null, ...readAgentRecord(path.join(dir, file)) }
    })
}

function metaOf(transcript: string): AgentMeta {
  const metaPath = transcript.replace(/\.jsonl$/, '.meta.json')
  return existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) as AgentMeta : {}
}

export function labelledTranscripts(cwd: string, projectsDir = claudeProjectsDir()): Map<string, string[]> {
  const index = new Map<string, string[]>()
  const transcripts = directories(path.join(projectsDir, projectKey(cwd)))
    .flatMap(session => directories(workflowsDir(session)))
    .flatMap(run => readdirSync(run).filter(file => file.startsWith('agent-') && file.endsWith('.jsonl')).map(file => path.join(run, file)))
  for (const transcript of transcripts) {
    const label = metaOf(transcript).description
    if (label != null)
      index.set(label, [...index.get(label) ?? [], transcript])
  }
  return index
}

export function labelledAgentTokens(index: Map<string, string[]>, label: string): number | null {
  const transcripts = index.get(label) ?? []
  if (transcripts.length === 0)
    return null
  return transcripts.reduce((sum, transcript) => sum + tokensWithoutCacheReads(readAgentRecord(transcript).usage), 0)
}

function runOf(sessionDir: string, dir: string): WorkflowRun {
  const agents = agentsIn(dir).map(({ label, type, usage }) => ({ label, type, usage }))
  const total = emptyUsage()
  for (const agent of agents)
    add(total, agent.usage)
  return { session: path.basename(sessionDir), run: path.basename(dir), startedAt: statSync(dir).mtime.toISOString(), agents, total }
}

function runDirsNamed(run: string, projectsDir: string): string[] {
  return directories(projectsDir)
    .flatMap(directories)
    .map(session => path.join(workflowsDir(session), run))
    .filter(dir => existsSync(dir))
}

function byStart(a: WorkflowRun, b: WorkflowRun): number {
  return a.startedAt.localeCompare(b.startedAt)
}

function runsNamedUnderOtherKeys(named: string[], key: string, projectsDir: string): WorkflowRun[] {
  if (named.length === 0)
    return []
  return directories(projectsDir)
    .filter(project => path.basename(project) !== key)
    .flatMap(directories)
    .flatMap(session => named
      .map(run => path.join(workflowsDir(session), run))
      .filter(dir => existsSync(dir))
      .map(dir => runOf(session, dir)))
}

export function collectWorkflowRuns(cwd: string, projectsDir = claudeProjectsDir()): WorkflowRun[] {
  return directories(path.join(projectsDir, projectKey(cwd)))
    .flatMap(collectRuns)
    .sort(byStart)
}

function resolvedPath(cwd: string): string | null {
  try {
    return realpathSync(cwd)
  }
  catch {
    return null
  }
}

function mainWorktreePath(cwd: string): string | null {
  const dotGit = path.join(cwd, '.git')
  if (!existsSync(dotGit) || !statSync(dotGit).isFile())
    return null
  const gitdir = readFileSync(dotGit, 'utf8').match(/^gitdir: *(\S.*)$/m)?.[1]?.trim()
  return gitdir?.match(/^(.+)\/\.git\/worktrees\/[^/]+\/?$/)?.[1] ?? null
}

function recordedElsewhere(cwd: string, key: string, projectsDir: string): string[] {
  return [resolvedPath(cwd), mainWorktreePath(cwd)]
    .filter((candidate): candidate is string => candidate != null)
    .map(projectKey)
    .filter(candidate => candidate !== key && existsSync(path.join(projectsDir, candidate)))
}

function lookalikeKeys(cwd: string, key: string, projectsDir: string): string[] {
  const suffix = `-${path.basename(cwd)}`
  return directories(projectsDir)
    .map(dir => path.basename(dir))
    .filter(name => name !== key && name.endsWith(suffix))
}

export class ClaudeCodeCostSource implements CostSource {
  readonly runtime: Runtime = 'claude-code'

  constructor(private readonly projectsDir: string = claudeProjectsDir()) {}

  readable(): boolean {
    return existsSync(this.projectsDir)
  }

  read(cwd: string, ledgerRuns: string[] = []): CostReading {
    const key = projectKey(cwd)
    const own = collectWorkflowRuns(cwd, this.projectsDir)
    const found = new Set(own.map(run => run.run))
    const elsewhere = runsNamedUnderOtherKeys(ledgerRuns.filter(run => !found.has(run)), key, this.projectsDir)
    const runs = [...own, ...elsewhere].sort(byStart)
    if (existsSync(path.join(this.projectsDir, key)) || elsewhere.length > 0)
      return { status: runs.length > 0 ? 'ok' : 'empty', runs, key, candidates: [] }
    const recorded = recordedElsewhere(cwd, key, this.projectsDir)
    if (recorded.length > 0)
      return { status: 'mismatch', runs: [], key, candidates: recorded }
    const lookalikes = lookalikeKeys(cwd, key, this.projectsDir)
    if (lookalikes.length > 0)
      return { status: 'unknown', runs: [], key, candidates: lookalikes }
    return { status: 'empty', runs: [], key, candidates: [] }
  }

  steps(run: string): RunDecomposition | null {
    const dirs = runDirsNamed(run, this.projectsDir)
    return dirs.length === 1 ? stepsOf(run, agentsIn(dirs[0])) : null
  }
}
