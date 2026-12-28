import type { BusWaitAsk } from './bus-contract.js'
import type { Question, QuestionKind, QuestionOption } from './question.js'
import { RATCHET_FILE } from '../layout/factory-paths.js'
import { parseQuestion } from './question.js'

export type WordedAsk = Omit<BusWaitAsk, 'question'> & { text: string, question?: Question }

export const KINDS_ONLY_THE_BUS_ASKS: readonly QuestionKind[] = ['owner-command', 'dead-end', 'release-run', 'bus-repair', 'intake-choice', 'window-question', 'round-limit']

export interface WindowAsked {
  need: BusWaitAsk['need']
  text: string
  card: number | null
  pr: number | null
  command?: string | null
  options?: unknown
  recommended?: unknown
}

interface Asked {
  kind: QuestionKind
  text: string
  options: readonly QuestionOption[]
  recommended: number
  why: string
  card?: number | null
  paths?: readonly string[]
  decision?: string | null
  rows?: readonly string[]
}

const FIRST = 1
const SECOND = 2
const OPTION_SEPARATOR = ': '
const RATCHET_ROW = /\b(?:boundary|debt|gate|lines|lines-scope|overlaps):[^\s,;()]*[\w*]/g

export const WINDOW_TAKES: QuestionOption = { label: 'leave it to the window', effect: 'the wait closes and a board alarm hands it to the window', action: 'window-takes' }
const NEW_ROUND: QuestionOption = { label: 'a new answer round', effect: 'the card gets an answer round on its pull request, with your comment as a decision', action: 'answer' }
const LAUNCH_AGAIN: QuestionOption = { label: 'launch it again', effect: 'the card has no pull request, so it goes back to the launch queue, with your comment as a decision', action: 'launch' }

function goesOnBy(pr: number | null): QuestionOption {
  return pr === null ? LAUNCH_AGAIN : NEW_ROUND
}

function questionOf({ card = null, paths = [], options, decision = null, rows = [], ...asked }: Asked): Question {
  return { contract: 1, id: `${asked.kind}-${card ?? 'bus'}`, card, paths: [...paths], options: [...options], ...asked, ...(decision === null ? {} : { decision }), ...(rows.length === 0 ? {} : { rows: [...rows] }) }
}

export function wordedAsk(ask: BusWaitAsk): WordedAsk {
  const parsed = parseQuestion(ask.question)
  if ('refused' in parsed)
    throw new Error(`an owner wait carries no question the contract accepts: ${parsed.refused.join('; ')}; nothing written`)
  return { ...ask, text: parsed.record.text }
}

export function ownerMergeQuestion(card: number | null, pr: number | null, text: string, decision: string | null = null): Question {
  const pull = pr === null ? 'the pull request' : `pull request #${pr}`
  return questionOf({
    kind: 'owner-merges',
    card,
    text,
    decision,
    options: [
      { label: 'I merge it on GitHub', effect: `the bus never merges ${pull}; the wait stays open until you merge it there`, action: 'keep-open' },
      card === null ? WINDOW_TAKES : { label: 'send it back', effect: `${pull} is not merged and the card gets an answer round with your comment`, action: 'answer' },
    ],
    recommended: FIRST,
    why: decision === null ? 'The merge policy leaves this merge to the owner.' : `${decision} lets the window decide the recomputed table, and only the merge itself is left.`,
  })
}

function commandQuestion(text: string, why: string, card: number | null = null): Question {
  return questionOf({
    kind: 'owner-command',
    card,
    text,
    options: [{ label: 'the command is run', effect: 'the wait closes and the bus goes on' }, WINDOW_TAKES],
    recommended: FIRST,
    why,
  })
}

export function allowLiveQuestion(text: string): Question {
  return commandQuestion(text, 'Only a decision of the owner lets a queue work live.')
}

export function witnessNotCheckedQuestion(card: number, text: string): Question {
  return commandQuestion(text, 'The host kills the launcher, so no check of the card runs until it starts by hand.', card)
}

export function unprovenHolderQuestion(text: string): Question {
  return commandQuestion(text, 'The bus cannot prove that the holder of the lock is dead, and a second supervisor must not start.')
}

export function roleStartQuestion(text: string): Question {
  return commandQuestion(text, 'The bus does not start this session itself.')
}

export function shardTermQuestion(text: string): Question {
  return commandQuestion(text, 'Only the owner renews the shard the window works under.')
}

export function growthQuestion(card: number | null, text: string): Question {
  return questionOf({
    kind: 'ratchet-growth',
    card,
    text,
    paths: [RATCHET_FILE.path],
    rows: [...new Set(text.match(RATCHET_ROW))],
    options: [
      card === null
        ? { label: 'I take the growth myself', effect: 'the wait closes; no card carries your answer, so the bus allows no row by it' }
        : { label: 'allow the growth', effect: 'the rows and values asked are recorded as allowed for the card, and the pull request goes on with them', action: 'allow-growth' },
      card === null ? WINDOW_TAKES : { label: 'cut the growth', effect: 'the card gets an answer round that brings the record back down', action: 'answer' },
    ],
    recommended: SECOND,
    why: 'Every row of the ratchet only falls.',
  })
}

function roundQuestion(card: number, pr: number | null, text: string, why: string): Question {
  return questionOf({ kind: 'dead-end', card, text, options: [goesOnBy(pr), WINDOW_TAKES], recommended: SECOND, why })
}

export function emptyRoundQuestion(card: number, pr: number | null, text: string): Question {
  return roundQuestion(card, pr, text, 'The last round changed nothing, so the same round without a new word ends the same way.')
}

export function unreadableTreeQuestion(card: number, pr: number | null, text: string): Question {
  return roundQuestion(card, pr, text, 'The tree has to be put in order before a session can work in it.')
}

export function deadEndQuestion(card: number, pr: number | null, text: string): Question {
  return questionOf({
    kind: 'dead-end',
    card,
    text,
    options: [goesOnBy(pr), WINDOW_TAKES],
    recommended: FIRST,
    why: 'No node moves the card in this state, so it stands until someone gives it a route.',
  })
}

export function stoppedCardQuestion(card: number, text: string, widen: readonly string[] = [], decision: string | null = null): Question {
  const goOn: QuestionOption = widen.length > 0
    ? { label: 'widen the touches', effect: `the card may change ${widen.join(', ')} and goes on`, action: 'widen' }
    : { label: 'go on', effect: 'your answer and its comment are bound to the card as a decision, and the card goes on under it' }
  return questionOf({
    kind: 'owner-kept-decision',
    card,
    text,
    paths: widen,
    decision,
    options: [goOn, { label: 'do not go on', effect: 'your answer is bound to the card as a decision, and its next session leaves out what it asked for' }],
    recommended: FIRST,
    why: 'The session stopped on this and cannot settle it itself.',
  })
}

export function lostRecutQuestion(card: number, pr: number, text: string, decide: string | null = null): Question {
  return questionOf({
    kind: 'card-recut',
    card,
    text,
    options: [
      WINDOW_TAKES,
      { label: 'one more round', effect: `continue-fixes is written for pull request #${pr} and the card goes on`, action: 'answer' },
      { label: 'merge it as it stands', effect: `the merge node takes pull request #${pr} past the round limit and runs its own checks`, action: 'merge' },
    ],
    recommended: decide === null ? FIRST : SECOND,
    why: decide ?? 'Whether the card was re-cut has to be checked before it is decided.',
  })
}

export function amendOwedQuestion(card: number, pr: number | null, text: string, widen: readonly string[] | null, decision: string | null = null): Question {
  const paths = widen ?? []
  const amended: QuestionOption = paths.length > 0
    ? { label: 'widen the touches', effect: `the card may change ${paths.join(', ')} and goes on`, action: 'widen' }
    : { label: 'the window amends the card', effect: 'the wait closes and the window writes the amend', action: 'window-takes' }
  return questionOf({
    kind: widen === null ? 'agent-question' : 'outside-touches',
    card,
    text,
    paths,
    decision,
    options: [amended, { ...goesOnBy(pr), label: 'keep the card as it is' }],
    recommended: FIRST,
    why: widen === null ? 'The same question came twice, so the body of the card does not answer it.' : 'The card cannot be done inside its touches.',
  })
}

export function releaseRunQuestion(text: string): Question {
  return questionOf({
    kind: 'release-run',
    text,
    options: [{ label: 'it is fixed or run again', effect: 'the wait closes' }, WINDOW_TAKES],
    recommended: FIRST,
    why: 'A red run on main holds the release until someone reads it.',
  })
}

export function busRepairQuestion(text: string): Question {
  return questionOf({
    kind: 'bus-repair',
    text,
    options: [{ label: 'the bus is repaired', effect: 'the wait closes; the nodes start once the stop flag is removed' }, WINDOW_TAKES],
    recommended: FIRST,
    why: 'The bus could not heal itself, and a wrong repair loses events.',
  })
}

export function intakeChoicesQuestion(text: string): Question {
  return questionOf({
    kind: 'intake-choice',
    text,
    options: [{ label: 'the choices are in the comment', effect: 'the wait closes and your comment is recorded as the decision on the draft' }, WINDOW_TAKES],
    recommended: FIRST,
    why: 'Intake admits nothing while a choice of the draft is open.',
  })
}

function goOnOrNot(command: string | null): QuestionOption[] {
  const byHand = command === null ? '' : `; the answer does not run ${command}, run it first`
  return [
    { label: 'go on', effect: `the window goes on as it proposes${byHand}` },
    { label: 'do not go on', effect: 'the window leaves it and follows your comment' },
  ]
}

function saidOption(said: unknown): QuestionOption {
  const [label = '', ...effect] = String(said).split(OPTION_SEPARATOR)
  if (label.trim() === '' || effect.join('').trim() === '')
    throw new Error(`an option of an owner wait reads "<label>: <effect>", not ${JSON.stringify(said)}; nothing written`)
  return { label: label.trim(), effect: effect.join(OPTION_SEPARATOR).trim() }
}

export function windowQuestion({ need, text, card, pr, command = null, options: said, recommended = FIRST }: WindowAsked): Question {
  const options = Array.isArray(said) ? said.map(saidOption) : []
  if (need === 'merge' && options.length > 0)
    throw new Error('a merge wait takes no options, the owner merges on GitHub; nothing written')
  if (need === 'merge')
    return ownerMergeQuestion(card, pr, text)
  return questionOf({ kind: 'window-question', card, text, options: options.length === 0 ? goOnOrNot(command) : options, recommended: Number(recommended), why: 'The window asks the owner and recommends this option.' })
}
