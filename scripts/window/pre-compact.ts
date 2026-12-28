import type { Programs } from '../ports/child-process.js'
import type { SessionOwner, WindowSession } from './window-heartbeat.js'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { HANDOFF_WRITE_COMMAND } from '../core/command-registry/owner-commands.js'
import { builtEntry, repositoryRoot } from '../core/layout/built-entry.js'
import { busWorktreeHome, defaultBusPath } from '../core/layout/bus-path.js'
import { processPrograms } from '../ports/child-process.js'
import { FRESH_MS, windowTreeHomes } from './exit.js'
import { PREV_LABEL, STATE_LABELS } from './handoff-check.js'
import { sessionHandoffOf } from './handoff-write.js'
import { PREFIX } from './loop.js'
import { handToRoot } from './root-handover.js'
import { tabWindowIn } from './tab.js'

export const PRE_COMPACT = 'pre-compact:'
export const NOT_A_TAB = `${PRE_COMPACT} not a tab window; nothing insured`
export const FRESH = `${PRE_COMPACT} the handoff was written within ${FRESH_MS / 1000}s; nothing insured`
export const INSURED = `${PRE_COMPACT} insurance handoff written through ${HANDOFF_WRITE_COMMAND}`
export const HANDOFF_WRITE_SCRIPT = fileURLToPath(new URL('./handoff-write-root.ts', import.meta.url))
const REPO_ROOT = `${repositoryRoot(fileURLToPath(new URL('.', import.meta.url)), '../..')}${path.sep}`

const HANDOFF_WRITE_TIMEOUT_MS = 20_000
const WRITTEN_STOP_HEADING = /^#{1,6} +STOP — (.+), \d{4}-\d{2}-\d{2}, session (\S+), boundary: .*$/
const GENERATED_LABELS = [PREV_LABEL, 'merged today', 'windows', 'stop reason']
const LIST_ENTRY = /^\s*[-*+]\s+#\d+/

export interface HandoffWriteRun {
  status: number | null
  stderr: string
}

export interface PreCompactDeps {
  window: WindowSession | null
  handoff: string | null
  mtime: (file: string) => number | undefined
  now: () => number
  read: (file: string) => string
  stateFromBus: boolean
  handoffWrite: (handoff: string, draft: string) => HandoffWriteRun
  err: (line: string) => void
}

function labelOf(line: string): string | null {
  return /^([a-z][a-z-]*(?: [a-z-]+)*):/i.exec(line.replace(/^[\s*+-]+/, ''))?.[1]?.toLowerCase() ?? null
}

export function insuranceDraftOf(handoff: string, stateFromBus: boolean): string {
  const dropped = new Set([...GENERATED_LABELS, ...(stateFromBus ? STATE_LABELS : [])])
  let inDroppedList = false
  return handoff.split(/\r?\n/).flatMap((line) => {
    const stop = WRITTEN_STOP_HEADING.exec(line)
    if (stop !== null)
      return [`role: ${stop[1]}`, `session: ${stop[2]}`]
    if (inDroppedList && LIST_ENTRY.test(line))
      return []
    const label = labelOf(line)
    inDroppedList = label !== null && dropped.has(label)
    return inDroppedList ? [] : [line]
  }).join('\n')
}

export function runPreCompact(deps: PreCompactDeps): number {
  if (deps.window === null || deps.handoff === null) {
    deps.err(NOT_A_TAB)
    return 0
  }
  const mtime = deps.mtime(deps.handoff)
  if (mtime === undefined) {
    deps.err(`${PRE_COMPACT} no handoff at ${deps.handoff}; nothing to insure from, write it with ${HANDOFF_WRITE_COMMAND}`)
    return 0
  }
  if (deps.now() - mtime <= FRESH_MS) {
    deps.err(FRESH)
    return 0
  }
  const run = deps.handoffWrite(deps.handoff, insuranceDraftOf(deps.read(deps.handoff), deps.stateFromBus))
  if (run.status === 0) {
    deps.err(`${INSURED}: ${deps.handoff}`)
    return 0
  }
  for (const line of run.stderr.split('\n').filter(Boolean))
    deps.err(line)
  deps.err(`${PRE_COMPACT} the insurance handoff was refused (exit ${run.status ?? 'none'}); ${deps.handoff} is unchanged and older than ${FRESH_MS / 1000}s`)
  return 1
}

function mtimeOf(file: string): number | undefined {
  try {
    return statSync(file).mtimeMs
  }
  catch {
    return undefined
  }
}

function handoffWriteOf(env: NodeJS.ProcessEnv, programs: Programs): (handoff: string, draft: string) => HandoffWriteRun {
  return (handoff, draft) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'pre-compact-'))
    try {
      const file = path.join(dir, 'draft.md')
      writeFileSync(file, draft)
      const run = programs.run(process.execPath, ['--import', 'tsx', HANDOFF_WRITE_SCRIPT, handoff, file], { cwd: REPO_ROOT, env, timeoutMs: HANDOFF_WRITE_TIMEOUT_MS })
      return { status: run.exitCode, stderr: (run.startError ?? run.runError)?.message ?? run.errors }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export function realPreCompactDeps(client: SessionOwner, env: NodeJS.ProcessEnv, now: () => number, dir: string = process.cwd(), programs: Programs = processPrograms): PreCompactDeps {
  return {
    window: tabWindowIn(client, env, dir, windowTreeHomes(env, defaultBusPath(), busWorktreeHome)),
    handoff: sessionHandoffOf(env, os.homedir(), dir),
    mtime: mtimeOf,
    now,
    read: file => readFileSync(file, 'utf8'),
    stateFromBus: existsSync(defaultBusPath()),
    handoffWrite: handoffWriteOf(env, programs),
    err: line => console.error(`${PREFIX}${line}`),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  void handToRoot(builtEntry(new URL('./pre-compact-root.ts', import.meta.url), import.meta.url).url)
