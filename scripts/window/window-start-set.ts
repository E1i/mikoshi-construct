import path from 'node:path'
import { promptTokens } from '../ports/client/claude/adapter.js'

export const WINDOW_START_BOUND = 30000
export const CORE_FILE = path.join('architecture', 'window-core.md')
export const HANDOFF_SOURCE = 'handoff'
export const HOOK_TAIL_SOURCE = 'window-core hook: compact-start'
const IMPORT_LINE = /^@(\S+)$/gm
const SCOPED_RULE = /^---\r?\n(?:.*\r?\n)*?paths:/
const RULE_FILE = /\.md$/

export interface StartReads {
  read: (file: string) => string | null
  entry: string
  rulesDir: string
  rules: readonly string[]
  hookTail: string
  handoff: string
}

export interface StartLoad {
  source: string
  tokens: number
}

export interface StartContext {
  loads: StartLoad[]
  tokens: number
  bound: number
  within: boolean
}

function importsOf(text: string): string[] {
  return [...text.matchAll(IMPORT_LINE)].map(match => match[1]!)
}

function memoryLoads(file: string, read: StartReads['read'], seen: Set<string>): StartLoad[] {
  const text = seen.has(file) ? null : read(file)
  if (text === null)
    return []
  seen.add(file)
  const imported = importsOf(text).flatMap(name => memoryLoads(path.join(path.dirname(file), name), read, seen))
  return [{ source: file, tokens: promptTokens(text) }, ...imported]
}

export function isUnscopedRule(text: string): boolean {
  return !SCOPED_RULE.test(text)
}

function ruleLoads(reads: StartReads): StartLoad[] {
  return reads.rules.filter(name => RULE_FILE.test(name)).sort().flatMap((name) => {
    const file = path.join(reads.rulesDir, name)
    const text = reads.read(file)
    return text !== null && isUnscopedRule(text) ? [{ source: file, tokens: promptTokens(text) }] : []
  })
}

function textLoad(source: string, text: string | null): StartLoad[] {
  return text === null || text === '' ? [] : [{ source, tokens: promptTokens(text) }]
}

export function windowStartContext(reads: StartReads, bound: number = WINDOW_START_BOUND): StartContext {
  const loads = [
    ...memoryLoads(reads.entry, reads.read, new Set()),
    ...ruleLoads(reads),
    ...textLoad(CORE_FILE, reads.read(CORE_FILE)),
    ...textLoad(HOOK_TAIL_SOURCE, reads.hookTail),
    ...textLoad(HANDOFF_SOURCE, reads.handoff),
  ]
  const tokens = loads.reduce((sum, load) => sum + load.tokens, 0)
  return { loads, tokens, bound, within: tokens <= bound }
}
