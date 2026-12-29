import type { BuiltEntry } from '../../core/layout/built-entry.js'
import type { MutantProcess } from '../../ports/mutant-process.js'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { builtEntry } from '../../core/layout/built-entry.js'
import { startMutantProcess } from '../../ports/mutant-process.js'

export type ChildOrder
  = | { order: 'open', tests: readonly string[], skipping: string | null, toTheEnd?: boolean }
    | { order: 'mutant', file: string, code: string }
    | { order: 'on-disk', file: string, title: string }
    | { order: 'close' }

export interface ChildAnswer { outcome: 'killed' | 'survived' | 'untested' | 'broken' | 'closed', why: string | null, ms: number }

export interface MutantTask {
  file: string
  code: string
  gap: string
  rank: number
  cost: number
  screen: readonly string[]
  confirm: readonly string[]
}

export type MutantOutcome = 'killed' | 'survived' | 'unchecked'

export interface MutantResult { outcome: MutantOutcome, why: string | null, screened: boolean }

export interface MutantRunParts {
  start: () => MutantProcess
  seconds: number
  skipping?: string | null
  lanes?: number
  leastDeadlineMs?: number
}

interface Job { at: number, file: string, code: string, tests: readonly string[] }
interface StepResult { outcome: 'killed' | 'survived' | 'untested' | 'unchecked', why: string | null }
interface OpenProcess { key: string, process: MutantProcess, deadlineMs: number }

export const MUTANT_LANES = 3
export const LEAST_DEADLINE_MS = 5000
export const KILLED_AT_THE_DEADLINE = 'the deadline'
export const NO_TEST_LOADS_IT = 'no test loads its file'
export const HANGS_AFTER_CLEAN_RUNS = 3
export const CLOSE_MS = 5000
const OPTION = '-'
const CHILD = startedAnywhere(builtEntry(new URL('./child.ts', import.meta.url), import.meta.url))

function startedAnywhere(entry: BuiltEntry): BuiltEntry {
  const { resolve } = createRequire(import.meta.url)
  return { ...entry, loader: entry.loader.map(part => part.startsWith(OPTION) ? part : pathToFileURL(resolve(part)).href) }
}

export function mutantChild(root: string): MutantProcess {
  return startMutantProcess(CHILD, root)
}

function keyOf(tests: readonly string[]): string {
  return tests.join('\n')
}

class MutantStep {
  readonly results = new Map<number, StepResult>()
  private readonly refused = new Map<string, string>()

  constructor(private readonly queue: Job[], private readonly until: number, private readonly parts: MutantRunParts) {}

  async run(): Promise<Map<number, StepResult>> {
    await Promise.all(Array.from({ length: Math.min(this.parts.lanes ?? MUTANT_LANES, this.queue.length) }, () => this.lane()))
    return this.results
  }

  private left(): number {
    return this.until - Date.now()
  }

  private async lane(): Promise<void> {
    let open: OpenProcess | null = null
    while (this.left() > 0) {
      const job = this.queue.shift()
      if (job === undefined)
        break
      const key = keyOf(job.tests)
      if (open !== null && open.key !== key) {
        await this.close(open)
        open = null
      }
      open ??= await this.open(key, job.tests)
      if (open !== null)
        open = await this.mutate(open, job)
      else if (this.refused.has(key))
        this.results.set(job.at, { outcome: 'unchecked', why: this.refused.get(key)! })
    }
    if (open !== null)
      await this.close(open)
  }

  private async close(open: Pick<OpenProcess, 'process'>): Promise<void> {
    await open.process.stop({ order: 'close' } satisfies ChildOrder, Math.min(CLOSE_MS, this.left()))
  }

  private async open(key: string, tests: readonly string[]): Promise<OpenProcess | null> {
    if (this.refused.has(key))
      return null
    const process = this.parts.start()
    const reply = await process.ask({ order: 'open', tests, skipping: this.parts.skipping ?? null } satisfies ChildOrder, this.left())
    if (reply.kind === 'late')
      return null
    const answer = reply.kind === 'answer' ? reply.answer as ChildAnswer : { outcome: reply.kind, why: reply.why }
    if (answer.outcome === 'survived')
      return { key, process, deadlineMs: Math.max(this.parts.leastDeadlineMs ?? LEAST_DEADLINE_MS, HANGS_AFTER_CLEAN_RUNS * answer.ms) }
    this.refused.set(key, `the unmutated file is not green: ${answer.why}`)
    await this.close({ process })
    return null
  }

  private async mutate(open: OpenProcess, job: Job): Promise<OpenProcess | null> {
    const left = this.left()
    const reply = await open.process.ask({ order: 'mutant', file: job.file, code: job.code } satisfies ChildOrder, Math.min(open.deadlineMs, left))
    if (reply.kind === 'answer') {
      const { outcome, why } = reply.answer as ChildAnswer
      this.results.set(job.at, { outcome: outcome === 'broken' || outcome === 'closed' ? 'unchecked' : outcome, why })
      return open
    }
    if (reply.kind === 'ended')
      this.results.set(job.at, { outcome: 'unchecked', why: `its process ended: ${reply.why}` })
    else if (left >= open.deadlineMs)
      this.results.set(job.at, { outcome: 'killed', why: KILLED_AT_THE_DEADLINE })
    return null
  }
}

function inConfirmOrder(tasks: readonly MutantTask[], passed: readonly number[]): number[] {
  const seen = new Map<string, number>()
  const turns = new Map(passed.map((at) => {
    const turn = (seen.get(tasks[at]!.gap) ?? 0) + 1
    seen.set(tasks[at]!.gap, turn)
    return [at, turn]
  }))
  return [...passed].sort((a, b) => {
    const [one, other] = [tasks[a]!, tasks[b]!]
    return one.rank - other.rank || one.cost - other.cost || keyOf(one.confirm).localeCompare(keyOf(other.confirm)) || turns.get(a)! - turns.get(b)!
  })
}

export async function runMutants(tasks: readonly MutantTask[], parts: MutantRunParts): Promise<MutantResult[]> {
  const endsAt = Date.now() + parts.seconds * 1000
  const results = new Map<number, MutantResult>()
  const step = (wanted: readonly number[], tests: 'screen' | 'confirm', until: number): Promise<Map<number, StepResult>> =>
    new MutantStep(wanted.map(at => ({ at, file: tasks[at]!.file, code: tasks[at]!.code, tests: tasks[at]![tests] })), until, parts).run()

  const confirm = async (passed: readonly number[], screened: ReadonlyMap<number, StepResult>): Promise<void> => {
    const confirmed = await step(inConfirmOrder(tasks, passed), 'confirm', endsAt)
    for (const at of passed) {
      const { outcome, why } = confirmed.get(at) ?? { outcome: 'unchecked', why: null }
      results.set(at, { outcome: outcome === 'untested' ? 'unchecked' : outcome, why, screened: screened.get(at)?.outcome === 'survived' })
    }
  }

  const screen = async (waiting: readonly number[]): Promise<number[]> => {
    const now = Date.now()
    const screened = await step(waiting.filter(at => tasks[at]!.screen.length > 0), 'screen', now + (endsAt - now) / 2)
    const passed: number[] = []
    const missed: number[] = []
    for (const at of waiting) {
      const result = screened.get(at)
      const { screen: own, confirm: whole } = tasks[at]!
      if (own.length === 0 || result?.outcome === 'untested' || (result?.outcome === 'survived' && keyOf(own) !== keyOf(whole)))
        passed.push(at)
      else if (result === undefined)
        missed.push(at)
      else
        results.set(at, { outcome: result.outcome as MutantOutcome, why: result.why, screened: result.outcome !== 'unchecked' })
    }
    await confirm(passed, screened)
    return missed
  }

  let waiting = tasks.flatMap(({ confirm: whole }, at) => {
    if (whole.length > 0)
      return [at]
    results.set(at, { outcome: 'unchecked', why: NO_TEST_LOADS_IT, screened: false })
    return []
  })
  let before: number
  do {
    before = waiting.length
    waiting = await screen(waiting)
  } while (waiting.length < before)
  return tasks.map((_, at) => results.get(at) ?? { outcome: 'unchecked', why: null, screened: false })
}
