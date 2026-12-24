import type { Programs } from '../ports/child-process.js'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { processPrograms } from '../ports/child-process.js'
import { killedAgainLine, launchLine, repairedRun } from '../ports/tree-publish.js'
import { inheritedRunRoot, RunRoot } from './run-root.js'

const PREFIX = '[run-root] '
const FORWARDED = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
export const SETTLE_MS = 1000
const REPORTER_FLAG = '--reporter'
const ACTIONS_REPORTERS = [`${REPORTER_FLAG}=default`, `${REPORTER_FLAG}=github-actions`]

export function withActionsReporters(argv: string[], env: NodeJS.ProcessEnv): string[] {
  const namesReporter = argv.some(arg => arg === REPORTER_FLAG || arg.startsWith(`${REPORTER_FLAG}=`))
  if (env.GITHUB_ACTIONS !== 'true' || argv[0] !== 'vitest' || namesReporter)
    return argv
  return [argv[0], ...ACTIONS_REPORTERS, ...argv.slice(1)]
}

export interface ClosableRoot { readonly path: string, close: () => boolean, exists: () => boolean }

export type Exit = (argv: string[], env: NodeJS.ProcessEnv) => Promise<number>

export function survivedTheRun(root: string): string {
  return `${PREFIX}${root} still exists after the run: a temp directory of this run was not removed`
}

export async function inRunRoot(argv: string[], run: Exit, say: (line: string) => void, root: ClosableRoot = RunRoot.open(), settleMs = SETTLE_MS): Promise<number> {
  let exitCode = 1
  try {
    exitCode = await run(argv, process.env)
  }
  finally {
    root.close()
    await sleep(settleMs)
    if (root.exists()) {
      root.close()
      say(survivedTheRun(root.path))
      exitCode = exitCode === 0 ? 1 : exitCode
    }
  }
  return exitCode
}

export async function inOwnOrInheritedRoot(argv: string[], run: Exit, say: (line: string) => void, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (inheritedRunRoot(env) !== undefined)
    return run(argv, env)
  return inRunRoot(argv, run, say)
}

function forwardSignal(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  }
  catch {}
}

export async function runCommand(argv: string[], env: NodeJS.ProcessEnv, programs: Programs = processPrograms): Promise<number> {
  let stopped = false
  const { end, killedAgain } = await repairedRun(launchLine(argv), process.cwd(), async () => {
    const { pid, ended } = programs.start(argv[0]!, argv.slice(1), { input: 'terminal', output: 'terminal', errors: 'terminal', env })
    let running = pid
    for (const signal of FORWARDED) {
      process.on(signal, () => {
        stopped = true
        if (running !== null)
          forwardSignal(running, signal)
      })
    }
    const { exitCode, signal, startError } = await ended
    running = null
    if (startError === null)
      return { status: exitCode, signal }
    process.stderr.write(`${PREFIX}${startError.message}\n`)
    return { status: 1, signal: null }
  }, () => stopped)
  if (killedAgain !== null)
    process.stderr.write(`${PREFIX}${killedAgainLine(killedAgain).trim()}\n`)
  return end.status ?? (end.signal === null ? 1 : 128 + os.constants.signals[end.signal as NodeJS.Signals])
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await inOwnOrInheritedRoot(withActionsReporters(process.argv.slice(2), process.env), runCommand, line => process.stderr.write(`${line}\n`))
}
