import type { GitRunner } from '../../ports/git.js'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { processGit } from '../../ports/git.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'

export const RATCHET_SCRIPT = 'scripts/contract/ratchet.ts'
export const NEW_BUS_TEST_FILES_FLAG = '--new-bus-test-files'
const MEASURE_MS = 5 * 60_000
const FETCH_MS = 60_000
const LOADER = ['--import', 'tsx']

export function newBusTestFilesAt(commit: string, repo: string, git: GitRunner = processGit): string[] | null {
  if (!existsSync(path.join(repo, RATCHET_SCRIPT)))
    return []
  git.readOrNull(repo, ['fetch', 'origin', MAIN_BRANCH], { timeoutMs: FETCH_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  try {
    const printed = execFileSync(process.execPath, [...LOADER, RATCHET_SCRIPT, NEW_BUS_TEST_FILES_FLAG, commit], { cwd: repo, encoding: 'utf8', timeout: MEASURE_MS, stdio: ['ignore', 'pipe', 'pipe'] })
    const files: unknown = JSON.parse(printed)
    return Array.isArray(files) && files.every(file => typeof file === 'string') ? files : null
  }
  catch {
    return null
  }
}
