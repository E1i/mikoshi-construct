import { consumerDecisionCommand } from '../../core/command-registry/consumer-commands.js'

export function generalDecisionLeftOut(wait: string, words: string): string {
  return `no decision is written: ${wait} names no card, so nothing would end it; to keep the answer as a standing rule run ${consumerDecisionCommand(words)}`
}
