import type { AgentStart, CrawlerState, Measured, WindowCrawler } from '../contract.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CRAWLER_STATES, NO_TRANSCRIPT } from '../contract.js'
import { measuredSession, stoppedTasksOf, subagentsDirOf } from './transcript.js'

interface TranscriptLine {
  type?: unknown
  message?: { role?: unknown, content?: unknown, stop_reason?: unknown }
}

interface ContentBlock {
  type?: unknown
  name?: unknown
  input?: Record<string, unknown>
}

const AGENT_FILE_PREFIX = 'agent-'
const SKILL_TOOL = 'Skill'
const SKILL_FIELDS = ['skill', 'command', 'name'] as const
const TURN_TYPES = new Set(['user', 'assistant'])
const TOOL_USE = 'tool_use'

function transcriptLinesOf(text: string): TranscriptLine[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as unknown
      return entry !== null && typeof entry === 'object' ? [entry as TranscriptLine] : []
    }
    catch {
      return []
    }
  })
}

function blocksOf(line: TranscriptLine): ContentBlock[] {
  const content = line.message?.content
  return Array.isArray(content) ? (content as unknown[]).filter((block): block is ContentBlock => block !== null && typeof block === 'object') : []
}

export function crawlerStateOf(text: string): CrawlerState {
  const last = transcriptLinesOf(text).filter(line => TURN_TYPES.has(String(line.type))).at(-1)
  const turnClosed = last?.type === 'assistant' && !blocksOf(last).some(block => block.type === TOOL_USE) && last.message?.stop_reason !== TOOL_USE
  return turnClosed ? CRAWLER_STATES.idle : CRAWLER_STATES.crawling
}

export function skillsOf(text: string): string[] {
  const names = transcriptLinesOf(text).flatMap(line => blocksOf(line).filter(block => block.type === TOOL_USE && block.name === SKILL_TOOL).flatMap((block) => {
    const name = SKILL_FIELDS.map(field => block.input?.[field]).find(value => typeof value === 'string' && value.trim() !== '')
    return typeof name === 'string' ? [name.trim()] : []
  }))
  return [...new Set(names)]
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

function metaOf(file: string): { agentType: string | null, description: string | null } {
  try {
    const meta = JSON.parse(readFileSync(file, 'utf8')) as { agentType?: unknown, description?: unknown } | null
    const textOf = (value: unknown): string | null => typeof value === 'string' && value.trim() !== '' ? value.trim() : null
    return { agentType: textOf(meta?.agentType), description: textOf(meta?.description) }
  }
  catch {
    return { agentType: null, description: null }
  }
}

function unmeasuredUsage(reason: string): { ctx: Measured<number>, spent: Measured<number> } {
  return { ctx: { unmeasured: reason }, spent: { unmeasured: reason } }
}

function usageOf(root: string, file: string): { ctx: Measured<number>, spent: Measured<number> } {
  try {
    const { context, spent } = measuredSession(root, file)
    return { ctx: context, spent }
  }
  catch (error) {
    return unmeasuredUsage(error instanceof Error ? error.message : String(error))
  }
}

export function windowCrawlersOf(root: string, transcript: string, text: string, agents: ReadonlyMap<string, AgentStart>): WindowCrawler[] {
  const stopped = stoppedTasksOf(text)
  const dir = subagentsDirOf(transcript)
  return [...agents].filter(([id]) => !stopped.has(id)).map(([id, start]) => {
    const base = path.join(dir, id.startsWith(AGENT_FILE_PREFIX) ? id : `${AGENT_FILE_PREFIX}${id}`)
    const meta = metaOf(`${base}.meta.json`)
    const agentText = readOrNull(`${base}.jsonl`)
    const usage = agentText === null ? unmeasuredUsage(NO_TRANSCRIPT) : usageOf(root, `${base}.jsonl`)
    return { id, kind: meta.agentType ?? start.type ?? id, description: meta.description, started_at: start.at, state: agentText === null ? CRAWLER_STATES.crawling : crawlerStateOf(agentText), ...usage }
  })
}
