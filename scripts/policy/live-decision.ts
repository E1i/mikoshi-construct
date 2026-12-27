import type { InForceDecision } from './decisions/index.js'
import { commandFor, quotedWords } from '../core/consumer-commands.js'
import { QUEUES } from '../core/identifiers.js'
import { checkoutDecisionCommand, decisionCommand, OWNER_SOURCE } from './decisions/decisions.js'

const OWNER_PREFIX = `${OWNER_SOURCE.replace(/[[\]]/g, '\\$&')} `
const UNTIL_TAIL = ' · until \\S+'

export function allowLiveText(queue: string): string {
  return `allow-live ${queue}`
}

export function namesQueueLive(text: string, queue: string): boolean {
  return new RegExp(`^(?:${OWNER_PREFIX})?${allowLiveText(queue)}(?:${UNTIL_TAIL})?$`).test(text.trim())
}

export function liveDecisionOf(decisions: readonly InForceDecision[], queue: string): number | null {
  return decisions.find(decision => namesQueueLive(decision.text, queue))?.decisionId ?? null
}

export function liveQueueReaders(): { queue: string, live: (decisions: readonly InForceDecision[]) => boolean }[] {
  return QUEUES.map(queue => ({ queue, live: decisions => liveDecisionOf(decisions, queue) !== null }))
}

export function allowLiveCommand(queue: string): string {
  return decisionCommand(allowLiveText(queue))
}

function allowLiveCommandWithoutTheMark(queue: string): string {
  return `${commandFor('answer-decide', 'installed')} ${quotedWords(allowLiveText(queue))}`
}

export function allowLiveCommandsEverPrinted(queue: string): string[] {
  return [allowLiveCommand(queue), allowLiveCommandWithoutTheMark(queue), checkoutDecisionCommand(allowLiveText(queue))]
}
