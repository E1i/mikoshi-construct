import type { SessionReading, Usage } from '../ports/client/contract.js'
import type { Reading } from './eddies-measure.js'
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { UNKNOWN } from './eddies-measure.js'
import { refuseLinks } from './unlinked-files.js'

const JOURNAL_VERSION = 1
const JOURNALS_FOLDER = '.construct'
const TURNS_FILE = 'turns.jsonl'

export interface TurnUsage {
  calls: number
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  models: string[]
}

export interface TurnLine {
  v: number
  kind: 'turn'
  session: string
  prompt: null
  startedAt: string
  endedAt: string
  end: string
  usage: Reading<TurnUsage>
  context: number | null
}

export interface TurnOfASession {
  session: string
  startedAt: Date
  endedAt: Date
  end: string
}

export class TurnUsages {
  private readonly totals = new Map<string, Usage>()

  constructor(private readonly totalOfTheThread: boolean) {}

  ofTheTurn(session: string, usage: Usage | null): Usage | null {
    const before = this.totals.get(session)
    if (usage === null || !this.totalOfTheThread)
      return usage
    this.totals.set(session, usage)
    const grownBy = (count: keyof Usage): number => Math.max(0, usage[count] - (before?.[count] ?? 0))
    return { input: grownBy('input'), cached: grownBy('cached'), cacheWrite: grownBy('cacheWrite'), output: grownBy('output'), reasoning: grownBy('reasoning') }
  }
}

export function turnLineOf({ session, startedAt, endedAt, end }: TurnOfASession, usage: Usage | null, { turns, model, contextTokens }: Pick<SessionReading, 'turns' | 'model' | 'contextTokens'>): TurnLine {
  return {
    v: JOURNAL_VERSION,
    kind: 'turn',
    session,
    prompt: null,
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    end,
    usage: usage === null ? UNKNOWN : { calls: turns ?? 1, input: usage.input, cacheWrite: usage.cacheWrite, cacheRead: usage.cached, output: usage.output, models: model === null ? [] : [model] },
    context: contextTokens,
  }
}

export function appendTurnLine(root: string, line: TurnLine): void {
  const folder = path.join(realpathSync(root), JOURNALS_FOLDER)
  mkdirSync(folder, { recursive: true })
  if (realpathSync(folder) !== folder)
    throw new Error(`${folder} stands behind a link, so no line is written there`)
  const file = path.join(folder, TURNS_FILE)
  refuseLinks([file])
  appendFileSync(file, `${JSON.stringify(line)}\n`)
}
