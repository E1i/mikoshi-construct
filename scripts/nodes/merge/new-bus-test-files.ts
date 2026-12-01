import type { GitRunner } from '../../ports/git.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { processGit } from '../../ports/git.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'

export const RATCHET_SCRIPT = 'scripts/contract/ratchet.ts'
export const NEW_BUS_TEST_FILES_FLAG = '--new-bus-test-files'
const MEASURE_MS = 5 * 60_000
const FETCH_MS = 60_000
const TREE_MS = 60_000
const LOADER = ['--import', 'tsx']
const DEPENDENCIES = 'node_modules'
const STDERR_TAIL = 500
export const MEASURE_TREE = '<merge-commit tree>'

export interface MeasureCause {
  exit: number | null
  signal: string | null
  timedOut: boolean
  stderrTail: string
}

export type NewBusTestFilesResult = { files: readonly string[] } | { cause: MeasureCause }

export function measureCauseText(cause: MeasureCause): string {
  const how = cause.timedOut ? `timed out after ${MEASURE_MS / 1000}s` : cause.signal !== null ? `killed by ${cause.signal}` : `exit ${cause.exit ?? 'unknown'}`
  return cause.stderrTail === '' ? how : `${how}, stderr: ${cause.stderrTail}`
}

function stderrTailOf(stderr: unknown): string {
  return typeof stderr === 'string' || stderr instanceof Uint8Array ? String(stderr).trim().slice(-STDERR_TAIL) : ''
}

function withoutTree(text: string, tree: readonly string[]): string {
  return tree.reduce((stable, spelling) => stable.replaceAll(spelling, MEASURE_TREE), text)
}

function causeOf(error: unknown, tree: readonly string[]): MeasureCause {
  const failed = error as { status?: unknown, signal?: unknown, code?: unknown, stderr?: unknown, message?: unknown } | null
  const timedOut = failed?.code === 'ETIMEDOUT'
  const stderr = stderrTailOf(typeof failed?.stderr === 'string' || failed?.stderr instanceof Uint8Array ? withoutTree(String(failed.stderr), tree) : undefined)
  return {
    exit: typeof failed?.status === 'number' ? failed.status : null,
    signal: typeof failed?.signal === 'string' ? failed.signal : null,
    timedOut,
    stderrTail: stderr === '' && typeof failed?.message === 'string' ? withoutTree(failed.message, tree).slice(-STDERR_TAIL) : stderr,
  }
}

function removeTree(repo: string, tree: string, git: GitRunner): void {
  rmSync(path.join(tree, DEPENDENCIES), { force: true })
  git.readOrNull(repo, ['worktree', 'remove', '--force', tree], { timeoutMs: TREE_MS })
  rmSync(tree, { recursive: true, force: true })
  git.readOrNull(repo, ['worktree', 'prune'], { timeoutMs: TREE_MS })
}

export function newBusTestFilesAt(commit: string, repo: string, git: GitRunner = processGit, measureMs = MEASURE_MS): NewBusTestFilesResult {
  if (!existsSync(path.join(repo, RATCHET_SCRIPT)))
    return { files: [] }
  git.readOrNull(repo, ['fetch', 'origin', MAIN_BRANCH], { timeoutMs: FETCH_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  const tree = mkdtempSync(path.join(tmpdir(), 'new-bus-test-files-'))
  const spellings = [realpathSync(tree), tree]
  try {
    git.read(repo, ['worktree', 'add', '--detach', tree, commit], { timeoutMs: TREE_MS })
    if (!existsSync(path.join(tree, RATCHET_SCRIPT)))
      return { files: [] }
    if (existsSync(path.join(repo, DEPENDENCIES)))
      symlinkSync(path.join(repo, DEPENDENCIES), path.join(tree, DEPENDENCIES))
    const printed = execFileSync(process.execPath, [...LOADER, RATCHET_SCRIPT, NEW_BUS_TEST_FILES_FLAG, commit], { cwd: tree, encoding: 'utf8', timeout: measureMs, stdio: ['ignore', 'pipe', 'pipe'] })
    const files: unknown = JSON.parse(printed)
    if (Array.isArray(files) && files.every(file => typeof file === 'string'))
      return { files }
    return { cause: { exit: 0, signal: null, timedOut: false, stderrTail: `printed ${printed.slice(0, STDERR_TAIL)}, not a list of paths` } }
  }
  catch (error) {
    return { cause: causeOf(error, spellings) }
  }
  finally {
    removeTree(repo, tree, git)
  }
}
