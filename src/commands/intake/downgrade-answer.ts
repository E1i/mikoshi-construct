import type { OwnerWords } from '../../../scripts/policy/decisions/decisions.js'

export { CHOICE_BESIDE } from '../../../scripts/policy/touch-scope.js'
export const ASKED_SEPARATOR = '; '
const OWNER_WORDS_BESIDE = ' — the owner\'s words: '
const KEPT_AS_ASKED = ' — the downgrade is not allowed, kept as asked: '
const CONSENT_WORDS = ['да', 'ага', 'угу', 'можно', 'ок', 'окей', 'хорошо', 'разрешаю', 'разрешено', 'согласен', 'согласна', 'понижай', 'понижайте', 'давай', 'yes', 'yep', 'yeah', 'ok', 'okay', 'sure', 'allow', 'allowed', 'approve', 'approved', 'go ahead', 'lgtm']
const A_CONSENT_WORD = `(?:${CONSENT_WORDS.map(word => word.replace(' ', '\\s+')).join('|')})`
const ONLY_CONSENT = new RegExp(`^${A_CONSENT_WORD}(?:[\\s\\p{P}]+${A_CONSENT_WORD})*[\\s\\p{P}]*$`, 'iu')
const ASKED_CARD_AND_WITNESS = /#(\d+)\s+(\S+)$/u

export interface DowngradeAnswer {
  words: string
  allowed: readonly string[]
  kept: readonly string[]
}

function namedIn(answer: string, token: string): boolean {
  return new RegExp(`(?<![\\p{L}\\d#])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(answer)
}

function namesTheAskedWitness(answer: string, action: string): boolean {
  const asked = ASKED_CARD_AND_WITNESS.exec(action)
  return asked !== null && namedIn(answer, `#${asked[1]}`) && namedIn(answer, asked[2]!)
}

function allowsTheAction(answer: string, action: string): boolean {
  return ONLY_CONSENT.test(answer.trim()) || namesTheAskedWitness(answer, action)
}

export function ownerAnswerOnADowngrade(waitId: string, asked: readonly string[], answer: string): DowngradeAnswer {
  const allowed = asked.filter(action => allowsTheAction(answer, action))
  const kept = asked.filter(action => !allowed.includes(action))
  const head = allowed.length > 0 ? `${waitId}: ${allowed.join(ASKED_SEPARATOR)}${OWNER_WORDS_BESIDE}${answer}` : `${waitId}: ${answer}`
  return { words: kept.length > 0 ? `${head}${KEPT_AS_ASKED}${kept.join(ASKED_SEPARATOR)}` : head, allowed, kept }
}

export function allowancesRecorded(words: string): string {
  const at = words.indexOf(OWNER_WORDS_BESIDE)
  if (at >= 0)
    return words.slice(0, at)
  return words.includes(KEPT_AS_ASKED) ? '' : words
}

function keptAllowances(words: string): string[] {
  const at = words.lastIndexOf(KEPT_AS_ASKED)
  return at < 0 ? [] : words.slice(at + KEPT_AS_ASKED.length).split(ASKED_SEPARATOR)
}

export function ownerAnsweredTheDowngrade(owner: readonly OwnerWords[], cardId: number, actions: readonly string[]): boolean {
  const answered = owner.filter(decision => decision.cards.includes(cardId)).flatMap(decision => keptAllowances(decision.words))
  return actions.length > 0 && actions.every(action => answered.includes(action))
}
