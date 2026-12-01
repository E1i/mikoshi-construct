import type { GitRunner } from '../ports/git.js'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { GATE_RUN } from '../core/events.js'
import { GENERATED_FILES } from '../core/generated-files.js'
import { processGit } from '../ports/git.js'

export const GATE_SOURCES = ['gate', 'prepush'] as const
export type GateSource = typeof GATE_SOURCES[number]

export const GATE_MODES = ['layered', 'full'] as const
export type GateMode = typeof GATE_MODES[number]

export const GATE_VERDICTS = ['green', 'red', 'broken'] as const
export type GateVerdict = typeof GATE_VERDICTS[number]

const GATE_RUN_ACTOR = 'worker'
const FULL_SHA = /^[0-9a-f]{40}$/
const TREE_HASH = /^[0-9a-f]{40,64}$/
const TREE_HASH_TIMEOUT_MS = 60_000
const GREEN_CODE = 0
const RED_CODE = 1

export interface GateRun {
  source: GateSource
  mode: GateMode
  reason: string
  seconds: number
  round: string | null
  card: number | null
  moduleFiles: boolean
  tests: number
  tree?: string | null
  verdict?: GateVerdict
}

export interface GateRunEvent {
  ts: string | null
  type: string
  actor: string | null
  cardId: number | null
  pr: number | null
  head: string | null
  dedupeKey: string
  payload: unknown
  legacy: boolean
}

export function sourceOf(round: string | null): GateSource {
  return round === null ? 'prepush' : 'gate'
}

export function touchesModuleFiles(touches: readonly string[]): boolean {
  return touches.includes(GENERATED_FILES.moduleFiles.path)
}

export function namedTests(args: readonly string[]): string[] {
  const flag = args.findIndex(arg => arg.startsWith('-'))
  return flag === -1 ? [...args] : args.slice(0, flag)
}

export function modeOfArgs(args: readonly string[] | null): GateMode {
  return args === null || namedTests(args).length > 0 ? 'layered' : 'full'
}

export function verdictOfCode(code: number): GateVerdict {
  return code === GREEN_CODE ? 'green' : code === RED_CODE ? 'red' : 'broken'
}

export function gateRunEvent(run: GateRun, ts: string): GateRunEvent {
  const { card, ...payload } = run
  return {
    ts,
    type: GATE_RUN,
    actor: `${GATE_RUN_ACTOR}:${run.source}:${process.pid}`,
    cardId: card,
    pr: null,
    head: run.round !== null && FULL_SHA.test(run.round) ? run.round : null,
    dedupeKey: `${GATE_RUN}:${run.source}:${run.round ?? 'none'}:${ts}`,
    payload,
    legacy: false,
  }
}

export const GATE_RUN_SPOOL = path.join('.construct', 'gate-runs.jsonl')

export function spooledGateRuns(spool: string): GateRunEvent[] {
  if (!existsSync(spool))
    return []
  return readFileSync(spool, 'utf8').split('\n').filter(line => line.trim() !== '').flatMap((line) => {
    try {
      return [JSON.parse(line) as GateRunEvent]
    }
    catch {
      return []
    }
  })
}

export function spoolGateRun(spool: string, event: GateRunEvent): void {
  mkdirSync(path.dirname(spool), { recursive: true })
  appendFileSync(spool, `${JSON.stringify(event)}\n`)
}

export function dropSpool(spool: string): void {
  rmSync(spool, { force: true })
}

export function spooledPayloadsIn(worktree: string): unknown[] {
  return spooledGateRuns(path.join(worktree, GATE_RUN_SPOOL)).filter(event => event.type === GATE_RUN).map(event => event.payload)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function greenOnTree(payloads: readonly unknown[], tree: string | null): boolean {
  return tree !== null && payloads.some(payload => isRecord(payload) && payload.tree === tree && payload.verdict === 'green')
}

export function leftAtContextLine(atContextLine: boolean, greenGate: boolean): boolean {
  return atContextLine && !greenGate
}

export function workingTreeHash(worktree: string, git: GitRunner = processGit): string | null {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'gate-tree-'))
  try {
    const index = path.resolve(worktree, git.read(worktree, ['rev-parse', '--git-path', 'index'], { timeoutMs: TREE_HASH_TIMEOUT_MS }).trim())
    const scratchIndex = path.join(scratch, 'index')
    if (existsSync(index))
      copyFileSync(index, scratchIndex)
    const options = { env: { ...process.env, GIT_INDEX_FILE: scratchIndex }, timeoutMs: TREE_HASH_TIMEOUT_MS }
    git.read(worktree, ['add', '-A'], options)
    const tree = git.read(worktree, ['write-tree'], options).trim()
    return TREE_HASH.test(tree) ? tree : null
  }
  catch {
    return null
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export function greenGateOn(worktree: string, busPayloads: () => readonly unknown[], git: GitRunner = processGit): string | null {
  const tree = workingTreeHash(worktree, git)
  if (tree === null)
    return null
  if (greenOnTree(spooledPayloadsIn(worktree), tree))
    return tree
  try {
    return greenOnTree(busPayloads(), tree) ? tree : null
  }
  catch {
    return null
  }
}
