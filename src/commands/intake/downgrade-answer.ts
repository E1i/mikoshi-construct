import type { OwnerWords } from '../../../scripts/policy/decisions/decisions.js'

const ALLOWANCES_SEPARATOR = '; '
const OWNER_WORDS_BESIDE = ' — the owner\'s words: '
const KEPT_AS_ASKED = ' — the downgrade is not allowed, kept as asked: '

export function allowancesRecorded(words: string): string {
  const at = words.indexOf(OWNER_WORDS_BESIDE)
  return at < 0 ? words : words.slice(0, at)
}

export function keepsTheDowngradeAsked(words: string): boolean {
  return words.includes(KEPT_AS_ASKED)
}

function keptAllowances(words: string): string[] {
  const at = words.lastIndexOf(KEPT_AS_ASKED)
  return at < 0 ? [] : words.slice(at + KEPT_AS_ASKED.length).split(ALLOWANCES_SEPARATOR)
}

export function ownerAnsweredTheDowngrade(owner: readonly OwnerWords[], cardId: number, actions: readonly string[]): boolean {
  return owner.some(decision => decision.cards.includes(cardId) && actions.every(action => keptAllowances(decision.words).includes(action)))
}
