import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import { commandFor, quotedWords } from '../core/command-registry/consumer-commands.js'
import { checkoutDecisionCommand, decisionCommand, OWNER_SOURCE } from './decisions/decisions.js'

const OWNER_PREFIX = `${OWNER_SOURCE.replace(/[[\]]/g, '\\$&')} `
const UNTIL_TAIL = ' · until \\S+'

export function allowLiveText(queue: string): string {
  return `allow-live ${queue}`
}

export function namesQueueLive(text: string, queue: string): boolean {
  return new RegExp(`^(?:${OWNER_PREFIX})?${allowLiveText(queue)}(?:${UNTIL_TAIL})?$`).test(text.trim())
}

export function liveDecisionOf(decisions: readonly ScopedDecision[], queue: string): number | null {
  return decisions.find(decision => namesQueueLive(decision.text, queue))?.decisionId ?? null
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
