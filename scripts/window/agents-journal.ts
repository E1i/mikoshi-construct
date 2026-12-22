import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const AGENTS_FILE = '.construct/window-agents.jsonl'

export interface AgentLine {
  event: string
  id: string
  type: string | null
  session: string | null
  at: string | null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function agentLines(text: string): AgentLine[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as Partial<Record<keyof AgentLine, unknown>> | null
      if (typeof entry?.event !== 'string' || typeof entry.id !== 'string')
        return []
      return [{ event: entry.event, id: entry.id, type: stringOrNull(entry.type), session: stringOrNull(entry.session), at: stringOrNull(entry.at) }]
    }
    catch {
      return []
    }
  })
}

export function agentsFileText(root: string): string {
  try {
    return readFileSync(path.join(root, AGENTS_FILE), 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return ''
    throw error
  }
}

export function liveAgentStarts(text: string, session: string): Map<string, { type: string | null, at: string | null }> {
  const live = new Map<string, { type: string | null, at: string | null }>()
  for (const line of agentLines(text)) {
    if (line.session !== session)
      continue
    if (line.event === 'start')
      live.set(line.id, { type: line.type, at: line.at })
    else if (line.event === 'stop')
      live.delete(line.id)
  }
  return live
}

export function agentsMarkOf(root: string): string | null {
  try {
    const stat = statSync(path.join(root, AGENTS_FILE))
    return `${stat.size}:${stat.mtimeMs}`
  }
  catch {
    return null
  }
}
