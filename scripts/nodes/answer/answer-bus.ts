import type { BusCardTransitions, BusContract } from '../../core/bus-contract.js'
import type { AnswerBusFile, AnswerRoundBus, AnswerSourceBus } from '../../core/repositories/answer-repository.js'
import type { ShardReads } from '../../policy/shards.js'

export type DowngradeWaitOpen = 'downgrade_wait_open'

export interface AnswerBus extends AnswerRoundBus, Pick<ShardReads, 'unendedWindowShardRows' | 'unspentShardRows'> {
  timeoutUnderLoadOutside: (question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string) => boolean
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, id: string) => string
  downgradeWaitOpen: DowngradeWaitOpen
  reviewRounds: number
  failuresToStop: number
}

export interface AnswerChildren {
  started: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, pid: number) => boolean
  around: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>) => Promise<number>
}

export interface AnswererBus extends AnswerBusFile, Pick<AnswerBus, 'appendEvent' | 'assertHeld' | 'isStaleLease' | 'timeoutUnderLoadOutside'> {
  machineOverloadedLine: (cardId: number, question: string, gate: string) => string
  childLog: (busPath: string, identity: (pid: number) => { pid: number, pgid: number, lstart: string } | null, env: NodeJS.ProcessEnv) => AnswerChildren
}

export interface AnswerCards extends BusCardTransitions {
  bus: AnswerBus
}

export type ScopeBus = BusContract & Pick<AnswerSourceBus, 'cardsOf'>
