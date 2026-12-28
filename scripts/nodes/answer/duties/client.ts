import type { Programs } from '../../../ports/child-process.js'
import { closeSync, openSync, writeSync } from 'node:fs'
import { processPrograms } from '../../../ports/child-process.js'

export interface AnswerRun {
  cwd: string
  command: string
  argv: string[]
  stdoutPath: string
  stderrPath: string
  env: NodeJS.ProcessEnv
  signal?: AbortSignal
  onLine?: (line: string) => void
  started?: (pid: number) => ((signal: NodeJS.Signals) => void) | void
}

export function spawnClient(run: AnswerRun, programs: Programs = processPrograms): Promise<number> {
  const outFd = openSync(run.stdoutPath, 'w')
  const errFd = openSync(run.stderrPath, 'w')
  let closed = false
  let partial = ''
  const closeOnce = (): void => {
    if (!closed) {
      closed = true
      if (partial !== '')
        run.onLine?.(partial)
      closeSync(outFd)
      closeSync(errFd)
    }
  }
  return new Promise((resolve, reject) => {
    const { pid, output, ended } = programs.start(run.command, run.argv, { cwd: run.cwd, env: run.env, output: 'piped', errors: errFd, stopOn: run.signal })
    const withdrawn = (): void => {
      closeOnce()
      reject(new DOMException('The operation was aborted', 'AbortError'))
    }
    run.signal?.addEventListener('abort', withdrawn, { once: true })
    const signalled = pid === null ? undefined : run.started?.(pid)
    output?.setEncoding('utf8')
    output?.on('data', (chunk: string) => {
      if (closed)
        return
      writeSync(outFd, chunk)
      const lines = `${partial}${chunk}`.split('\n')
      partial = lines.pop() ?? ''
      for (const line of lines)
        run.onLine?.(line)
    })
    const exitCodeOfTheRun = async (): Promise<number> => {
      const { exitCode, signal, startError } = await ended
      run.signal?.removeEventListener('abort', withdrawn)
      closeOnce()
      if (startError !== null)
        throw new Error(startError.message)
      if (signal !== null && typeof signalled === 'function')
        signalled(signal as NodeJS.Signals)
      return exitCode ?? 1
    }
    exitCodeOfTheRun().then(resolve, reject)
  })
}
