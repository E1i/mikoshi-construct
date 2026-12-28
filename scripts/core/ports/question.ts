export const QUESTION_KINDS = {
  'version-pr': 'owner',
  'npm-stage': 'owner',
  'security-invariants': 'owner',
  'ratchet-growth': 'owner',
  'claude-config': 'owner',
  'owner-merges': 'owner',
  'workflows': 'owner',
  'dropped-witness': 'owner',
  'witness-moved': 'window',
  'outside-touches': 'window',
  'agent-question': 'window',
  'card-recut': 'owner',
  'owner-kept-decision': 'owner',
  'owner-path': 'owner',
  'owner-command': 'owner',
  'dead-end': 'owner',
  'release-run': 'owner',
  'bus-repair': 'owner',
  'intake-choice': 'owner',
  'window-question': 'owner',
  'round-limit': 'owner',
} as const satisfies Readonly<Record<string, 'owner' | 'window'>>

const QUESTION_CONTRACT = 1
export const ANSWER_CONTRACT = 1
const MIN_OPTIONS = 2
export const OPTION_ACTIONS = ['merge', 'review', 'answer', 'launch', 'widen', 'allow-downgrade', 'allow-growth', 'keep-open', 'window-takes'] as const
const ACTIONS_ONLY_THE_BUS_OFFERS: readonly unknown[] = ['merge', 'allow-downgrade', 'allow-growth'] satisfies OptionAction[]

export type OptionAction = typeof OPTION_ACTIONS[number]
export type QuestionKind = keyof typeof QUESTION_KINDS
export type QuestionDecider = typeof QUESTION_KINDS[QuestionKind]

export interface QuestionOption { label: string, effect: string, action?: OptionAction }

export interface Question {
  contract: typeof QUESTION_CONTRACT
  id: string
  kind: QuestionKind
  card: number | null
  text: string
  paths: string[]
  options: QuestionOption[]
  recommended: number
  why: string
  decision?: string | null
  rows?: string[]
  at?: { pr: number, head: string }
}

export interface Answer {
  contract: typeof ANSWER_CONTRACT
  question: string
  option: number
  by: QuestionDecider
  comment: string | null
}

export interface Refused { refused: string[] }

export type Parsed<T> = { record: T } | Refused
export type Chosen = { option: QuestionOption } | Refused

type Check = (value: unknown, at: string) => string[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function refusedUnless(holds: (value: unknown) => boolean, expected: string): Check {
  return (value, at) => holds(value) ? [] : [`${at}: expected ${expected}`]
}

function fieldsOf(fields: Readonly<Record<string, Check>>, optional: Readonly<Record<string, Check>> = {}): Check {
  return (value, at) => {
    if (!isRecord(value))
      return [`${at}: expected an object`]
    const faults = Object.entries(fields).flatMap(([key, check]) =>
      Object.hasOwn(value, key) ? check(value[key], `${at}.${key}`) : [`${at}.${key}: missing`])
    const optionalFaults = Object.entries(optional).flatMap(([key, check]) => Object.hasOwn(value, key) ? check(value[key], `${at}.${key}`) : [])
    const unknown = Object.keys(value).filter(key => !Object.hasOwn(fields, key) && !Object.hasOwn(optional, key)).map(key => `${at}.${key}: unknown key`)
    return [...faults, ...optionalFaults, ...unknown]
  }
}

function listOf(entry: Check): Check {
  return (value, at) => Array.isArray(value)
    ? value.flatMap((item, index) => entry(item, `${at}[${index}]`))
    : [`${at}: expected a list`]
}

function orNull(check: Check): Check {
  return (value, at) => value === null ? [] : check(value, at)
}

function versionIs(version: number): Check {
  return refusedUnless(value => value === version, `contract version ${version}`)
}

const isFilledText = refusedUnless(value => typeof value === 'string' && value !== '', 'text that is not empty')
const isWholeNumber = refusedUnless(Number.isInteger, 'a whole number')
const isDecider = refusedUnless(value => value === 'owner' || value === 'window', 'owner or window')
const isKind = refusedUnless(value => typeof value === 'string' && Object.hasOwn(QUESTION_KINDS, value), `a known kind, one of ${Object.keys(QUESTION_KINDS).join(', ')}`)
const isAction = refusedUnless(value => (OPTION_ACTIONS as readonly unknown[]).includes(value), `a known action, one of ${OPTION_ACTIONS.join(', ')}`)
const isDecision = refusedUnless(value => typeof value === 'string' && /^D-\d+$/.test(value), 'a decision in force, D-<N>')
const isHead = refusedUnless(value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value), 'a full head sha')
const areOptions = listOf(fieldsOf({ label: isFilledText, effect: isFilledText }, { action: isAction }))
const areEnough: Check = (value, at) => Array.isArray(value) && value.length < MIN_OPTIONS ? [`${at}: fewer than ${MIN_OPTIONS} options`] : []
const questionFaults = fieldsOf(
  { contract: versionIs(QUESTION_CONTRACT), id: isFilledText, kind: isKind, card: orNull(isWholeNumber), text: isFilledText, paths: listOf(isFilledText), options: (value, at) => [...areOptions(value, at), ...areEnough(value, at)], recommended: isWholeNumber, why: isFilledText },
  { decision: orNull(isDecision), rows: listOf(isFilledText), at: fieldsOf({ pr: isWholeNumber, head: isHead }) },
)
const answerFaults = fieldsOf({ contract: versionIs(ANSWER_CONTRACT), question: isFilledText, option: isWholeNumber, by: isDecider, comment: orNull(refusedUnless(value => typeof value === 'string', 'text')) })

function noSuchOption(at: string, option: number, count: number): string[] {
  return option >= 1 && option <= count ? [] : [`${at}: ${option} is not one of the ${count} options`]
}

function recommendationFaults(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.options) || !Number.isInteger(value.recommended))
    return []
  return noSuchOption('question.recommended', Number(value.recommended), value.options.length)
}

function actionFaults(value: unknown, isRefused: (action: unknown) => boolean, why: string): string[] {
  const options: unknown[] = isRecord(value) && Array.isArray(value.options) ? value.options : []
  return options.flatMap((option, index) => isRecord(option) && isRefused(option.action) ? [`question.options[${index}].action: ${why}`] : [])
}

export function parseQuestion(value: unknown): Parsed<Question> {
  const namesNoPath = isRecord(value) && Array.isArray(value.paths) && value.paths.length === 0
  const namesNoHead = isRecord(value) && value.kind === 'round-limit' && !Object.hasOwn(value, 'at')
  const refused = [...questionFaults(value, 'question'), ...recommendationFaults(value), ...actionFaults(value, action => namesNoPath && action === 'widen', 'widen needs a path in question.paths'), ...(namesNoHead ? ['question.at: a round-limit question names the head it is asked for'] : [])]
  return refused.length > 0 ? { refused } : { record: value as Question }
}

export function parseSessionQuestion(value: unknown): Parsed<Question> {
  const refused = actionFaults(value, action => ACTIONS_ONLY_THE_BUS_OFFERS.includes(action), 'only the bus offers this action, never a session')
  const parsed = parseQuestion(value)
  return refused.length === 0 ? parsed : { refused: [...('refused' in parsed ? parsed.refused : []), ...refused] }
}

export function parseAnswer(value: unknown): Parsed<Answer> {
  const refused = answerFaults(value, 'answer')
  return refused.length > 0 ? { refused } : { record: value as Answer }
}

export function chosenOption(question: Question, answer: Answer): Chosen {
  const refused = [
    ...(answer.question === question.id ? [] : [`answer.question: ${answer.question} is not the question ${question.id}`]),
    ...noSuchOption('answer.option', answer.option, question.options.length),
    ...(answer.by === 'window' && QUESTION_KINDS[question.kind] === 'owner' ? [`answer.by: the owner decides ${question.kind}, not the window`] : []),
  ]
  return refused.length > 0 ? { refused } : { option: question.options[answer.option - 1] }
}
