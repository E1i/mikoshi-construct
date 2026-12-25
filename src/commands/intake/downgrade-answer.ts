import type { OwnerWords } from '../../../scripts/policy/decisions/decisions.js'

export { CHOICE_BESIDE } from '../../../scripts/policy/touch-scope.js'
const OWNER_WORDS_BESIDE = ' — the owner\'s words: '
const KEPT_AS_ASKED = ' — the downgrade is not allowed, kept as asked: '
const GOES_ON_AS_A_LONGER_ID = /^\w/

export interface LoweredWitness {
  id: string
  old: string
  weaker: string | null
  unfit: boolean
}

export function downgradeQuestion(card: number, { id, old, weaker, unfit }: LoweredWitness): object {
  return {
    contract: 1,
    id: `dropped-witness-${card}-${id}`,
    kind: 'dropped-witness',
    card,
    text: `card #${card} weakens its witness ${id}; old: ${old}; new: ${weaker ?? 'no witness in its place'}`,
    paths: [],
    options: [
      { label: 'allow this weaker witness', effect: `while this answer is in force, card #${card} is admitted with any form of ${id}: the one written now, and a later, still weaker one, without a question`, action: 'allow-downgrade' },
      { label: 'keep the old one', effect: `card #${card} is not admitted with a weaker ${id}, and intake does not ask it again while this answer is in force` },
    ],
    recommended: unfit ? 1 : 2,
    why: unfit ? 'Intake found the old witness unfit: it names a path that is absent on the base, so it proves nothing there.' : 'A weaker witness proves less than the card was admitted with.',
  }
}

export function keptAsAsked(action: string): string {
  return `keep the old one${KEPT_AS_ASKED}${action}`
}

export function allowancesRecorded(words: string): string {
  const at = words.indexOf(OWNER_WORDS_BESIDE)
  if (at >= 0)
    return words.slice(0, at)
  return words.includes(KEPT_AS_ASKED) ? '' : words
}

export function ownerKeptTheWitness(owner: readonly OwnerWords[], cardId: number, action: string): boolean {
  return owner.filter(({ cards }) => cards.includes(cardId)).some(({ words }) => {
    const [, ...kept] = words.split(KEPT_AS_ASKED)
    return kept.flatMap(each => each.split(action).slice(1)).some(rest => !GOES_ON_AS_A_LONGER_ID.test(rest))
  })
}
