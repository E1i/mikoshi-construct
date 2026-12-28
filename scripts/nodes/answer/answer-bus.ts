import type { AnswerBusFile, AnswerRoundBus, AnswerRoundCards } from '../../core/repositories/answer-repository.js'
import type { ShardPort } from '../../core/repositories/rule-repository.js'

export interface AnswerBus extends AnswerRoundBus, Pick<ShardPort, 'unendedWindowShardRows' | 'unspentShardRows'> {
  timeoutUnderLoadOutside: (question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string) => boolean
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, id: string) => string
}

export interface AnswerChildren {
  started: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, pid: number) => boolean
  around: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>) => Promise<number>
}

export interface AnswererBus extends AnswerBusFile, Pick<AnswerBus, 'appendEvent' | 'assertHeld' | 'isStaleLease' | 'timeoutUnderLoadOutside'> {
  machineOverloadedLine: (cardId: number, question: string, gate: string) => string
  childLog: (busPath: string, identity: (pid: number) => { pid: number, pgid: number, lstart: string } | null, env: NodeJS.ProcessEnv) => AnswerChildren
}

export interface HoldingCardTransitions extends AnswerRoundCards {
  bus: AnswerBus
}
