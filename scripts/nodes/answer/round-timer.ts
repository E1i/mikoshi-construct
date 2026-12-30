import type { ClientAdapter } from '../../ports/client/contract.js'
import type { StreamBlock } from './stream-edits.js'
import { gateInShellLine, mentionsTheGate } from './gate-shell-line.js'
import { blocksOf, streamLineOf } from './stream-edits.js'

export function readableLine(client: Pick<ClientAdapter, 'streamedCommand'>, line: string): string {
  const command = client.streamedCommand?.(line) ?? null
  return command === null ? line : streamLineOf(command)
}

export interface StepSeconds {
  lease?: number
  tree?: number
  spawn: number | null
  first_turn: number | null
  gate: number | null
  push: number | null
}

const MS_PER_TENTH = 100

export const GATE_DECISIONS = ['green', 'red', 'unrun', 'undeclared'] as const
export type GateDecision = typeof GATE_DECISIONS[number]
type GateRunOutcome = Exclude<GateDecision, 'undeclared'>

const GATE_COULD_NOT_RUN = /timed out|time limit|operation not permitted|sandbox/i

function textOf(content: unknown): string {
  if (typeof content === 'string')
    return content
  return Array.isArray(content) ? content.map(part => typeof part === 'object' && part !== null && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '').join('\n') : ''
}

export function gateRunOutcome(isError: unknown, content: unknown): GateRunOutcome {
  if (GATE_COULD_NOT_RUN.test(textOf(content)) && isError === true)
    return 'unrun'
  return isError === true ? 'red' : 'green'
}

const GATE_FAILED_IN_ITS_OUTPUT = /ELIFECYCLE|ERR_PNPM_|Command failed with exit code [1-9]/

export function pipedGateRunOutcome(content: unknown): GateRunOutcome {
  return GATE_FAILED_IN_ITS_OUTPUT.test(textOf(content)) ? 'red' : 'unrun'
}

export function gateDecisionOf(declared: number, outcomes: readonly GateRunOutcome[]): GateDecision | null {
  if (declared === 0)
    return 'undeclared'
  if (outcomes.length < declared)
    return null
  return outcomes.includes('unrun') ? 'unrun' : outcomes.includes('red') ? 'red' : 'green'
}

export function secondsOf(ms: number): number {
  return Math.round(ms / MS_PER_TENTH) / 10
}

export const IN_THE_BACKGROUND = ' (run in the background)'

function runsInTheBackground(block: StreamBlock): boolean {
  return block.input?.run_in_background === true
}

export class RoundTimer {
  private spawned: number | null = null
  private firstLine: number | null = null
  private firstTurn: number | null = null
  private gateMs: number | null = null
  private pushMs: number | null = null
  private readonly running = new Map<string, { at: number, command: string, outcomeHidden: boolean }>()
  private readonly outcomes = new Map<string, GateRunOutcome>()
  private readonly said = new Map<string, string>()
  private readonly offForm = new Set<string>()

  constructor(private readonly now: () => number, private readonly gate: readonly string[]) {}

  spawning(): void {
    this.spawned ??= this.now()
  }

  line(text: string): void {
    const at = this.now()
    const read = blocksOf(text)
    if (read === null)
      return
    this.firstLine ??= at
    if (read.type === 'assistant') {
      this.firstTurn ??= at
      for (const block of read.blocks.filter(each => each.type === 'tool_use' && typeof each.id === 'string' && typeof each.input?.command === 'string'))
        this.used(block.id as string, block.input?.command as string, runsInTheBackground(block), at)
    }
    for (const block of read.blocks.filter(each => each.type === 'tool_result' && typeof each.tool_use_id === 'string')) {
      const started = this.running.get(block.tool_use_id as string)
      if (started !== undefined) {
        this.running.delete(block.tool_use_id as string)
        this.gateMs = (this.gateMs ?? 0) + at - started.at
        this.said.set(started.command, textOf(block.content))
        this.outcomes.set(started.command, started.outcomeHidden ? pipedGateRunOutcome(block.content) : gateRunOutcome(block.is_error, block.content))
      }
    }
  }

  pushing<T>(push: () => T): T {
    const started = this.now()
    try {
      return push()
    }
    finally {
      this.pushMs = (this.pushMs ?? 0) + this.now() - started
    }
  }

  steps(): StepSeconds {
    const between = (from: number | null, to: number | null): number | null => from === null || to === null ? null : secondsOf(to - from)
    return {
      spawn: between(this.spawned, this.firstLine),
      first_turn: between(this.firstLine, this.firstTurn),
      gate: this.gateMs === null ? null : secondsOf(this.gateMs),
      push: this.pushMs === null ? null : secondsOf(this.pushMs),
    }
  }

  decision(): GateDecision | null {
    return gateDecisionOf(this.gate.length, [...this.outcomes.values()])
  }

  greenGateOutput(): string {
    return this.decision() === 'green' ? [...this.said.values()].join('\n') : ''
  }

  offFormGateCommands(): string[] {
    return [...this.offForm]
  }

  private used(id: string, command: string, inTheBackground: boolean, at: number): void {
    const found = gateInShellLine(command, this.gate)
    if (found !== null && !inTheBackground) {
      this.running.set(id, { at, command: found.gate, outcomeHidden: found.piped && !found.pipefail })
      return
    }
    if (found !== null || this.gate.some(each => mentionsTheGate(command, each)))
      this.offForm.add(inTheBackground ? `${command}${IN_THE_BACKGROUND}` : command)
  }
}
