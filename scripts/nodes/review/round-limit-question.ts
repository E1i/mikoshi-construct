import type { Question, QuestionOption } from '../../core/ports/question.js'

export interface LimitStop {
  cardId: number
  pr: number
  head: string
  line: string
  blocking: readonly string[]
  repeats: boolean
  offersACut: boolean
}

interface Recommended {
  option: QuestionOption
  why: string
}

const CUT: QuestionOption = { label: 'cut the rest into a new card', effect: 'the wait closes and a board alarm hands the window the cut of the open findings into a card of their own', action: 'window-takes' }

function acceptedAt({ pr, head }: LimitStop): QuestionOption {
  return { label: 'accept the pull request', effect: `allow-merge is written for pull request #${pr} at ${head}, and the merge node runs its own checks`, action: 'merge' }
}

function fixedAt({ pr, head }: LimitStop): QuestionOption {
  return { label: 'one more round of fixes', effect: `continue-fixes is written for pull request #${pr} at ${head}, and the card gets one more round`, action: 'answer' }
}

function closedBy({ pr }: LimitStop): QuestionOption {
  return { label: 'close it', effect: `pull request #${pr} is not merged, and a board alarm hands the window its close`, action: 'window-takes' }
}

function openFindings({ blocking }: LimitStop): string {
  return `${blocking.length} open, the first: ${blocking[0]!.replace(/\s+/g, ' ').trim()}`
}

function recommendedFor(stop: LimitStop, accept: QuestionOption, round: QuestionOption): Recommended {
  if (stop.blocking.length === 0)
    return { option: accept, why: 'The review left only surviving mutations and notes, and none of them blocks the merge.' }
  if (stop.offersACut)
    return { option: CUT, why: `The findings of the review can be cut from the card; ${openFindings(stop)}` }
  if (stop.repeats)
    return { option: round, why: `The findings repeat an earlier round and offer no cut, so the next round needs your comment on how to close them; ${openFindings(stop)}` }
  return { option: round, why: `The findings of the review block the merge and offer no cut; ${openFindings(stop)}` }
}

export function roundLimitQuestion(stop: LimitStop): Question {
  const [accept, round] = [acceptedAt(stop), fixedAt(stop)]
  const options = [accept, round, ...(stop.offersACut ? [CUT] : []), closedBy(stop)]
  const { option, why } = recommendedFor(stop, accept, round)
  return {
    contract: 1,
    id: `round-limit-${stop.cardId}`,
    kind: 'round-limit',
    card: stop.cardId,
    text: stop.line,
    paths: [],
    options,
    recommended: options.indexOf(option) + 1,
    why,
    at: { pr: stop.pr, head: stop.head },
  }
}
