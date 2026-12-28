import type { OwnerWait } from '../../../src/commands/board/index.js'
import type { Lore } from '../../../src/ui/lore/index.js'
import { waitTarget } from '../../../src/commands/board/screens.js'
import { OWNER_ANSWER_START } from '../../core/command-registry/consumer-commands.js'
import { parseQuestion } from '../../core/ports/question.js'
import { isTheOwners } from '../../policy/question-decider.js'

export function questionLines(wait: OwnerWait, lore: Lore): string[] | null {
  if (wait.question === undefined)
    return null
  const target = waitTarget(wait)
  const name = target === null ? wait.id : `${wait.id} ${target}`
  const parsed = parseQuestion(wait.question)
  if ('refused' in parsed)
    return [lore.boardQuestionUnreadable(name, wait.text, parsed.refused.join('; '))]
  const { text, options, recommended, why } = parsed.record
  return [
    lore.boardQuestionAsks(name, text),
    ...options.map(({ label, effect }, index) => lore.boardQuestionOption(index + 1, label, effect, `${OWNER_ANSWER_START} ${wait.id} ${index + 1}`)),
    lore.boardQuestionRecommended(recommended, why),
    lore.boardQuestionDecider(isTheOwners(parsed.record) ? 'owner' : 'window'),
  ]
}
