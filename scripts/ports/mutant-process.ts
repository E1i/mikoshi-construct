import type { ChildProcess } from 'node:child_process'
import type { BuiltEntry } from '../core/layout/built-entry.js'
import { spawn } from 'node:child_process'
import process from 'node:process'

export const TECHNOLOGY_WORDS = ['spawn', 'stderr'] as const

export type MutantReply
  = | { kind: 'answer', answer: unknown }
    | { kind: 'late' }
    | { kind: 'ended', why: string }

export interface MutantProcess {
  ask: (message: object, withinMs: number) => Promise<MutantReply>
  stop: (farewell: object, withinMs: number) => Promise<void>
}

export type MutantEntry = Pick<BuiltEntry, 'file' | 'loader'>

const OUTER_VITEST = 'VITEST'
const KEPT_ERROR_CHARACTERS = 2000
const ERROR_LINE = /^\w*Error: .*/m
const NO_WARNING = '--disable-warning=ExperimentalWarning'

function withoutTheOuterVitest(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith(OUTER_VITEST)))
}

export function endGroup(leader: number): void {
  try {
    process.kill(-leader, 'SIGKILL')
  }
  catch {}
}

export function endGroupWithTheParent(): void {
  const end = (): void => endGroup(process.pid)
  process.on('disconnect', end)
  if (!process.connected)
    end()
}

class MutantProcessGroup implements MutantProcess {
  private readonly child: ChildProcess
  private readonly gone: Promise<void>
  private settle: (reply: MutantReply) => void = () => {}
  private ended: string | null = null
  private errors = ''

  constructor(entry: MutantEntry, root: string) {
    this.child = spawn(process.execPath, [NO_WARNING, ...entry.loader, entry.file], { cwd: root, env: withoutTheOuterVitest(process.env), detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    this.child.stderr?.on('data', (chunk) => {
      this.errors = `${this.errors}${String(chunk)}`.slice(0, KEPT_ERROR_CHARACTERS)
    })
    this.child.on('message', answer => this.settle({ kind: 'answer', answer }))
    this.gone = new Promise((resolve) => {
      const end = (why: string): void => {
        this.ended ??= why
        this.settle({ kind: 'ended', why: this.ended })
        resolve()
      }
      this.child.once('error', error => end(error.message))
      this.child.once('exit', () => this.kill())
      this.child.once('close', (code, signal) => end(ERROR_LINE.exec(this.errors)?.[0] ?? `it exited with ${signal ?? code}`))
    })
  }

  ask(message: object, withinMs: number): Promise<MutantReply> {
    if (this.ended !== null)
      return Promise.resolve({ kind: 'ended', why: this.ended })
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.kill()
        this.settle({ kind: 'late' })
      }, withinMs)
      this.settle = (reply) => {
        clearTimeout(timer)
        resolve(reply)
      }
      this.child.send(message, () => {})
    })
  }

  async stop(farewell: object, withinMs: number): Promise<void> {
    await this.ask(farewell, withinMs)
    this.kill()
    await this.gone
  }

  private kill(): void {
    if (this.ended === null)
      endGroup(this.child.pid!)
  }
}

export function startMutantProcess(entry: MutantEntry, root: string): MutantProcess {
  return new MutantProcessGroup(entry, root)
}
