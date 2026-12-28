import type { Programs } from '../ports/child-process.js'
import { closeSync, openSync } from 'node:fs'
import { processPrograms } from '../ports/child-process.js'
import { killedAgainLine, launchLine, repairedStep } from '../ports/tree-publish.js'

export interface PnpmResult {
  code: number
  stdout: string
  stderr: string
}

const PNPM_OUTPUT_LIMIT = 64 * 1024 * 1024

export function runPnpmCommand(cwd: string, args: string[], input?: string, programs: Programs = processPrograms): PnpmResult {
  const { end, killedAgain } = repairedStep(launchLine(['pnpm', ...args]), cwd, () => {
    const { exitCode, ...ran } = programs.run('pnpm', args, { cwd, input, outputLimit: PNPM_OUTPUT_LIMIT })
    return { ...ran, status: exitCode }
  })
  const said = (end.startError ?? end.runError)?.message ?? end.errors
  return { code: end.status ?? 1, stdout: end.output, stderr: `${said}${killedAgainLine(killedAgain)}` }
}

export async function runInstall(cwd: string, logPath: string, programs: Programs = processPrograms): Promise<number> {
  const logFd = openSync(logPath, 'w')
  try {
    const { exitCode, startError } = await programs.start('pnpm', ['install', '--frozen-lockfile'], { cwd, output: logFd, errors: logFd }).ended
    if (startError !== null)
      throw new Error(startError.message)
    return exitCode ?? 1
  }
  finally {
    closeSync(logFd)
  }
}
