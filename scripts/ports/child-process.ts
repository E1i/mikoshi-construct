import type { SpawnSyncReturns } from 'node:child_process'
import type { Writable } from 'node:stream'
import { spawn, spawnSync } from 'node:child_process'
import process from 'node:process'
import { PassThrough, Readable } from 'node:stream'

export interface ProgramFailure {
  code: string | null
  message: string
}

export interface ProgramEnd {
  exitCode: number | null
  signal: string | null
  startError: ProgramFailure | null
  runError: ProgramFailure | null
}

export interface ProgramResult extends ProgramEnd {
  output: string
  errors: string
}

export interface ProgramPlace {
  cwd?: string
  env?: Readonly<Record<string, string | undefined>>
}

export interface RunOptions extends ProgramPlace {
  input?: string | Uint8Array
  output?: 'kept' | 'dropped'
  errors?: 'kept' | 'shown' | 'dropped'
  timeoutMs?: number
  endSignal?: 'SIGTERM' | 'SIGKILL'
  outputLimit?: number
}

export interface TerminalOptions extends ProgramPlace {
  input?: 'terminal' | 'dropped'
  timeoutMs?: number
  endSignal?: 'SIGTERM' | 'SIGKILL'
}

export type StreamTarget = 'piped' | 'dropped' | 'terminal' | number

export interface StartOptions extends ProgramPlace {
  detached?: boolean
  input?: StreamTarget
  output?: StreamTarget
  errors?: StreamTarget
  stopOn?: AbortSignal
}

export interface StartedProgram {
  pid: number | null
  input: Writable | null
  output: Readable | null
  errors: Readable | null
  exited: Promise<ProgramEnd>
  ended: Promise<ProgramEnd>
  refusedAtOnce?: ProgramFailure
}

export interface Programs {
  run: (program: string, args: readonly string[], options?: RunOptions) => ProgramResult
  runInTerminal: (program: string, args: readonly string[], options?: TerminalOptions) => ProgramEnd
  start: (program: string, args: readonly string[], options?: StartOptions) => StartedProgram
}

const OUTPUT_LIMIT_BYTES = 1024 * 1024
const STREAM_MODES = { piped: 'pipe', dropped: 'ignore', terminal: 'inherit' } as const
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }

function failureOf(error: unknown): ProgramFailure {
  const { code, message } = error as NodeJS.ErrnoException
  return { code: code ?? null, message }
}

function endOf({ pid, status, signal, error }: SpawnSyncReturns<string>): ProgramEnd {
  const failure = error === undefined ? null : failureOf(error)
  const started = pid !== 0
  return { exitCode: status, signal, startError: started ? null : failure, runError: started ? failure : null }
}

function notStarted(error: unknown): ProgramEnd {
  return { exitCode: null, signal: null, startError: failureOf(error), runError: null }
}

function neverStarted(ended: Promise<ProgramEnd>): StartedProgram {
  return { pid: null, input: null, output: null, errors: null, exited: ended, ended }
}

function refusedAtOnce(refusal: ProgramFailure): StartedProgram {
  return { ...neverStarted(Promise.resolve({ exitCode: null, signal: null, startError: refusal, runError: null })), refusedAtOnce: refusal }
}

export function unlessRefused(started: StartedProgram): StartedProgram {
  if (started.refusedAtOnce !== undefined)
    throw new Error(started.refusedAtOnce.message)
  return started
}

export function endGroup(leader: number): void {
  try {
    process.kill(-leader, 'SIGKILL')
  }
  catch {}
}

function streamMode(target: StreamTarget): 'pipe' | 'ignore' | 'inherit' | number {
  return typeof target === 'number' ? target : STREAM_MODES[target]
}

function streamTargets({ detached = false, input = 'dropped', output, errors }: StartOptions): [StreamTarget, StreamTarget, StreamTarget] {
  const unnamed = detached ? 'dropped' : 'piped'
  return [input, output ?? unnamed, errors ?? unnamed]
}

export const processPrograms: Programs = {
  run(program, args, { cwd, env, input, output = 'kept', errors = 'kept', timeoutMs, endSignal, outputLimit = OUTPUT_LIMIT_BYTES } = {}) {
    const ran = spawnSync(program, args, {
      cwd,
      env,
      input,
      encoding: 'utf8',
      stdio: [input === undefined ? 'ignore' : 'pipe', output === 'dropped' ? 'ignore' : 'pipe', errors === 'dropped' ? 'ignore' : 'pipe'],
      timeout: timeoutMs,
      killSignal: endSignal,
      maxBuffer: outputLimit,
    })
    const result = { ...endOf(ran), output: ran.stdout ?? '', errors: ran.stderr ?? '' }
    if (errors === 'shown')
      process.stderr.write(result.errors)
    return result
  },
  runInTerminal(program, args, { cwd, env, input = 'terminal', timeoutMs, endSignal } = {}) {
    return endOf(spawnSync(program, args, { cwd, env, encoding: 'utf8', stdio: [STREAM_MODES[input], 'inherit', 'inherit'], timeout: timeoutMs, killSignal: endSignal }))
  },
  start(program, args, options = {}) {
    const { cwd, env, detached = false, stopOn } = options
    try {
      const child = spawn(program, args, { cwd, env, detached, stdio: streamTargets(options).map(streamMode), signal: stopOn })
      const endOn = async (event: 'exit' | 'close'): Promise<ProgramEnd> => new Promise((resolve) => {
        child.on('error', (error) => {
          if (child.pid === undefined)
            resolve(notStarted(error))
        })
        child.once(event, (exitCode: number | null, signal: string | null) => resolve({ exitCode, signal, startError: null, runError: null }))
      })
      const exited = endOn('exit')
      const ended = endOn('close')
      if (child.pid === undefined)
        return neverStarted(ended)
      if (detached)
        child.unref()
      return { pid: child.pid, input: child.stdin, output: child.stdout, errors: child.stderr, exited, ended }
    }
    catch (error) {
      return refusedAtOnce(failureOf(error))
    }
  },
}

export function outputOf(program: string, args: readonly string[], options: RunOptions = {}, programs: Programs = processPrograms): string {
  const { exitCode, startError, runError, output, errors } = programs.run(program, args, options)
  const broken = startError ?? runError
  if (broken !== null)
    throw new Error(broken.message)
  if (exitCode !== 0)
    throw new Error([`Command failed: ${[program, ...args].join(' ')}`, ...(errors === '' ? [] : [errors])].join('\n'))
  return output
}

export type ProgramCall
  = | { form: 'run', program: string, args: string[], options: RunOptions }
    | { form: 'runInTerminal', program: string, args: string[], options: TerminalOptions }
    | { form: 'start', program: string, args: string[], options: StartOptions }

export type ProgramAnswer = Partial<ProgramResult> & Pick<StartedProgram, 'refusedAtOnce'>

export class InMemoryPrograms implements Programs {
  readonly calls: ProgramCall[] = []

  constructor(private readonly answer: (call: ProgramCall) => ProgramAnswer = () => ({})) {}

  run(program: string, args: readonly string[], options: RunOptions = {}): ProgramResult {
    return this.answered({ form: 'run', program, args: [...args], options })
  }

  runInTerminal(program: string, args: readonly string[], options: TerminalOptions = {}): ProgramEnd {
    const { output: _, errors: __, ...end } = this.answered({ form: 'runInTerminal', program, args: [...args], options })
    return end
  }

  start(program: string, args: readonly string[], options: StartOptions = {}): StartedProgram {
    const { output, errors, refusedAtOnce: refusal, ...end } = this.answered({ form: 'start', program, args: [...args], options })
    if (refusal !== undefined)
      return refusedAtOnce(refusal)
    const ended = Promise.resolve(end)
    if (end.startError !== null)
      return neverStarted(ended)
    const [inputTarget, outputTarget, errorsTarget] = streamTargets(options)
    return {
      pid: this.calls.length,
      input: inputTarget === 'piped' ? new PassThrough() : null,
      output: outputTarget === 'piped' ? Readable.from([output]) : null,
      errors: errorsTarget === 'piped' ? Readable.from([errors]) : null,
      exited: ended,
      ended,
    }
  }

  private answered(call: ProgramCall): ProgramResult & Pick<StartedProgram, 'refusedAtOnce'> {
    this.calls.push(call)
    const answer = this.answer(call)
    const exitCode = answer.startError != null || answer.signal != null ? null : ENDED_WELL.exitCode
    return { ...ENDED_WELL, output: '', errors: '', exitCode, ...answer }
  }
}
