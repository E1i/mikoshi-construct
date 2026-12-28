import type { Programs } from '../ports/child-process.js'
import type { VitestReport } from './vitest-report.js'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { processPrograms } from '../ports/child-process.js'

export const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..')
export const RETRY = '--retry=1'
export const PASS_WITH_NO_TESTS = '--passWithNoTests'

export interface VitestRun { status: number | null, report: VitestReport | null, error: string | null }

export function testScript(root = REPO_ROOT): string[] {
  const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  return scripts.test!.split(' ')
}

export function runVitest(args: readonly string[], env: NodeJS.ProcessEnv = process.env, root = REPO_ROOT, programs: Programs = processPrograms): VitestRun {
  const dir = mkdtempSync(path.join(tmpdir(), 'prepush-'))
  const report = path.join(dir, 'report.json')
  try {
    const [command, ...script] = testScript(root)
    const { exitCode, startError, runError } = programs.runInTerminal(command!, [...script, ...args, '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], { cwd: root, env, input: 'dropped' })
    return {
      status: exitCode,
      report: existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) as VitestReport : null,
      error: (startError ?? runError)?.message ?? null,
    }
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
