import path from 'node:path'
import { consumerDecisionCommand, STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'

export const DECISIONS_FILE = 'owner-decisions.md'

export function decisionsFileOf(busPath: string): string {
  return path.join(path.dirname(busPath), DECISIONS_FILE)
}

export const PREFIX = '[decisions] '
export const WRITER_MARKER = 'decisions:add'
export const OWNER_SOURCE = '[owner]'
const STANDING_MARK = 'standing'
export const DECISION_FORMAT = `- D-N · <date> — <decision> [· supersedes D-K D-L] [· card #A #B] [· release <plan id>] [· ${STANDING_MARK}] [· until <YYYY-MM-DDTHH:MMZ>] [· ${WRITER_MARKER}] [· superseded-by D-M]`
export const SPENT_MARK_OF_THE_OLD_FILES = 54
export const NEW_FILE_HEADER = `# Owner decisions\n\nA projection of the decisions table in the bus, rebuilt by the bus. Add a decision with ${pnpmCommand(WRITER_MARKER)}.\n`

const TERM = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2})?Z'
const PLAN_ID = '\\w[\\w.-]*'
const FIELD_PATTERNS: Record<string, string> = {
  'D-N': 'D-(?<number>[1-9]\\d*)',
  'D-M': 'D-(?<supersededBy>[1-9]\\d*)',
  '<date>': '\\d{4}-\\d{2}-\\d{2}(?: ~\\d{2}:\\d{2}Z)?',
  '<decision>': '(?<body>\\S.*?)',
  '#A #B': '(?<cards>#[1-9]\\d*(?: #[1-9]\\d*)*)',
  '<plan id>': `(?<release>${PLAN_ID})`,
  [STANDING_MARK]: `(?<standing>${STANDING_MARK})`,
  '<YYYY-MM-DDTHH:MMZ>': `(?<until>${TERM})`,
  [WRITER_MARKER]: `(?<written>${WRITER_MARKER})`,
  'D-K D-L': '(?<supersedes>D-[1-9]\\d*(?: D-[1-9]\\d*)*)',
}
const FIELD = new RegExp(`(${Object.keys(FIELD_PATTERNS).join('|')})`)
const OPTIONAL_TAIL = / \[([^\]]+)\]/g
const LIST_START = /^\s*(?:[-*+]|\d+[.)])\s|^\s*D-/
const NUMBER_ATTEMPT = /^\s*(?:[-*+]\s+)?D-/
const SUPERSEDING_MENTION = /superseded-by|\bsupersedes D-\d/i
const TAIL_IN_BODY = new RegExp(`· (?:${WRITER_MARKER}\\b|card #)`)
const TRAILING_UNTIL = new RegExp(`\\s(?:· )?until (?<until>${TERM})$`)
const UNTIL_ATTEMPT = /\buntil\W*\d{4}-\d{2}-\d{2}/i
const CARD_MENTION = /(?<!PR )#[1-9]\d*/

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function patternOf(part: string): string {
  return part.split(FIELD).map((piece, index) => index % 2 === 1 ? FIELD_PATTERNS[piece]! : escapeRegExp(piece)).join('')
}

function lineShape(format: string): RegExp {
  const optionals = [...format.matchAll(OPTIONAL_TAIL)]
  const required = optionals.length === 0 ? format : format.slice(0, optionals[0]!.index)
  const tails = optionals.map(optional => `(?: ${patternOf(optional[1]!)})?`).join('')
  return new RegExp(`^${patternOf(required)}${tails}$`)
}

const DECISION_LINE = lineShape(DECISION_FORMAT)

export interface Term {
  until: string | null
  unread: boolean
}

export interface Decision {
  number: number
  line: number
  text: string
  body: string
  cards: number[]
  release: string | null
  standing: boolean
  term: Term
  written: boolean
  supersedes: number[]
  supersededBy: number | null
}

export interface OffFormatLine {
  line: number
  numbered: boolean
}

export interface Decisions {
  decisions: Decision[]
  offFormat: OffFormatLine[]
}

function decisionOf(text: string, line: number): Decision | null {
  const groups = DECISION_LINE.exec(text)?.groups
  if (groups === undefined || SUPERSEDING_MENTION.test(groups.body!) || TAIL_IN_BODY.test(groups.body!))
    return null
  return {
    number: Number(groups.number),
    line,
    text,
    body: groups.body!,
    cards: groups.cards === undefined ? [] : groups.cards.split(' ').map(card => Number(card.slice(1))),
    release: groups.release ?? null,
    standing: groups.standing !== undefined,
    term: termOf(groups.body!, groups.until),
    written: groups.written !== undefined,
    supersedes: groups.supersedes === undefined ? [] : groups.supersedes.split(' ').map(reference => Number(reference.slice(2))),
    supersededBy: groups.supersededBy === undefined ? null : Number(groups.supersededBy),
  }
}

export function parseDecisions(text: string): Decisions {
  const decisions: Decision[] = []
  const offFormat: OffFormatLine[] = []
  let listStarted = false
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    listStarted ||= LIST_START.test(raw)
    if (!listStarted || raw.trim() === '')
      continue
    const decision = decisionOf(raw.trim(), index + 1)
    if (decision === null)
      offFormat.push({ line: index + 1, numbered: NUMBER_ATTEMPT.test(raw) })
    else
      decisions.push(decision)
  }
  return { decisions, offFormat }
}

export function calendarTerm(until: string): boolean {
  const ms = Date.parse(until)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(until.slice(0, -1))
}

export function termOf(body: string, tail?: string): Term {
  const trailing = TRAILING_UNTIL.exec(body)
  const rest = trailing === null ? body : body.slice(0, trailing.index)
  const terms = [tail, trailing?.groups?.until].filter(term => term !== undefined)
  const until = terms[0] ?? null
  return { until, unread: terms.length > 1 || UNTIL_ATTEMPT.test(rest) || (until !== null && !calendarTerm(until)) }
}

export function lapsed(term: Term, now: Date): boolean {
  return term.unread || (term.until !== null && Date.parse(term.until) <= now.getTime())
}

export function boundText(decision: Decision): string {
  return decision.term.until === null || TRAILING_UNTIL.test(decision.body) ? decision.body : `${decision.body} · until ${decision.term.until}`
}

export function inForce(decisions: readonly Decision[], now: Date = new Date()): Decision[] {
  const retired = new Set(decisions.flatMap(decision => decision.supersedes))
  return decisions.filter(decision => decision.supersededBy === null && !retired.has(decision.number) && !lapsed(decision.term, now))
}

export function visibleToCard(decision: { cards: readonly number[] }, card: number | null): boolean {
  return card === null || decision.cards.length === 0 || decision.cards.includes(card)
}

const CARD_IN_TEXT = /(?<!PR )#([1-9]\d*)/g
const CARD_RANGE_IN_TEXT = /(?<!PR )#([1-9]\d*)\s*[-–]\s*#([1-9]\d*)/g
const PR_IN_TEXT = /\bPR #([1-9]\d*)/g

function numbersIn(text: string, pattern: RegExp): number[] {
  return [...text.matchAll(pattern)].map(match => Number(match[1]))
}

function rangeCovers(text: string, card: number): boolean {
  return [...text.matchAll(CARD_RANGE_IN_TEXT)].some(match => Number(match[1]) <= card && card <= Number(match[2]))
}

export function namesCard(decision: { cards: readonly number[], text: string }, card: number, pr: number | null = null): boolean {
  return decision.cards.includes(card)
    || numbersIn(decision.text, CARD_IN_TEXT).includes(card)
    || rangeCovers(decision.text, card)
    || (pr !== null && numbersIn(decision.text, PR_IN_TEXT).includes(pr))
}

function offFormatRefusals(lines: readonly OffFormatLine[]): string[] {
  return lines.map(({ line, numbered }) => `${PREFIX}line ${line}: ${numbered ? 'a decision off the format' : 'a decision without D-N'}; every decision is ${DECISION_FORMAT}`)
}

export function supersedingWayOut(number: number): string {
  return `pnpm ${WRITER_MARKER} --supersedes D-${number} ${STANDING_FLAG} "${OWNER_SOURCE} <what D-${number} says now>" retires every record of D-${number}`
}

function repeatedNumberRefusals(decisions: readonly Decision[]): string[] {
  const seen = new Map<number, number>()
  const refusals: string[] = []
  for (const decision of decisions) {
    const first = seen.get(decision.number)
    if (first === undefined)
      seen.set(decision.number, decision.line)
    else
      refusals.push(`${PREFIX}D-${decision.number}: on line ${first} and line ${decision.line}; a number names one decision; ${supersedingWayOut(decision.number)}`)
  }
  return refusals
}

function orderRefusals(decisions: readonly Decision[]): string[] {
  const seen = new Set<number>()
  const refusals: string[] = []
  let previous = 0
  for (const decision of decisions) {
    if (seen.has(decision.number))
      continue
    seen.add(decision.number)
    if (decision.number < previous)
      refusals.push(`${PREFIX}D-${decision.number} on line ${decision.line}: after D-${previous}; numbers only rise in file order`)
    previous = decision.number
  }
  return refusals
}

function unmarkedRefusals(decisions: readonly Decision[]): string[] {
  const firstWritten = decisions.find(decision => decision.written)
  if (firstWritten === undefined)
    return []
  return decisions
    .filter(decision => decision.line > firstWritten.line && !decision.written)
    .map(decision => `${PREFIX}D-${decision.number} on line ${decision.line}: no ${WRITER_MARKER} marker after D-${firstWritten.number}, which has one; append a decision with pnpm ${WRITER_MARKER}`)
}

function supersedingRefusals(decisions: readonly Decision[]): string[] {
  const numbers = new Set(decisions.map(decision => decision.number))
  return decisions.flatMap((decision) => {
    if (decision.supersededBy === null)
      return []
    if (decision.supersededBy === decision.number)
      return [`${PREFIX}D-${decision.number}: superseded-by itself`]
    if (decision.supersededBy < decision.number && decision.supersededBy !== SPENT_MARK_OF_THE_OLD_FILES)
      return [`${PREFIX}D-${decision.number}: superseded-by D-${decision.supersededBy}, an earlier number; the replacement takes a new, later number`]
    return numbers.has(decision.supersededBy) ? [] : [`${PREFIX}D-${decision.number}: superseded-by D-${decision.supersededBy}, which is not in the file`]
  })
}

function supersedesRefusals(decisions: readonly Decision[]): string[] {
  return decisions.flatMap(decision => decision.supersedes.flatMap((target) => {
    if (target === decision.number)
      return [`${PREFIX}D-${decision.number}: supersedes itself`]
    return target > decision.number ? [`${PREFIX}D-${decision.number}: supersedes D-${target}, a later number; a decision retires only an earlier one`] : []
  }))
}

function duplicateInForceRefusals(decisions: readonly Decision[]): string[] {
  const seen = new Map<string, number>()
  const refusals: string[] = []
  for (const decision of inForce(decisions)) {
    const key = decision.body.toLowerCase().replace(/\s+/g, ' ')
    const first = seen.get(key)
    if (first === undefined)
      seen.set(key, decision.number)
    else
      refusals.push(`${PREFIX}D-${decision.number} repeats D-${first}, both in force; mark one superseded-by the other`)
  }
  return refusals
}

function untilRefusals(decisions: readonly Decision[]): string[] {
  return decisions
    .filter(decision => decision.term.unread)
    .map(decision => `${PREFIX}D-${decision.number} on line ${decision.line}: an until that does not read as · until <YYYY-MM-DDTHH:MMZ> at the end of the decision; it is not in force`)
}

export function decisionsRefusals(text: string): string[] {
  const { decisions, offFormat } = parseDecisions(text)
  return [
    ...offFormatRefusals(offFormat),
    ...repeatedNumberRefusals(decisions),
    ...orderRefusals(decisions),
    ...unmarkedRefusals(decisions),
    ...supersedingRefusals(decisions),
    ...supersedesRefusals(decisions),
    ...duplicateInForceRefusals(decisions),
    ...untilRefusals(decisions),
  ]
}

export function stampOf(now: Date): string {
  const iso = now.toISOString()
  return `${iso.slice(0, 10)} ~${iso.slice(11, 16)}Z`
}

function cardTail(cards: readonly number[]): string {
  return cards.length === 0 ? '' : ` · card ${[...new Set(cards)].map(card => `#${card}`).join(' ')}`
}

function untilTail(until: string | null): string {
  return until === null ? '' : ` · until ${until}`
}

export interface DecisionTails {
  cards: readonly number[]
  release: string | null
  standing: boolean
  until: string | null
}

function tailsOf({ cards, release, standing, until }: DecisionTails): string {
  return `${cardTail(cards)}${release === null ? '' : ` · release ${release}`}${standing ? ` · ${STANDING_MARK}` : ''}${untilTail(until)}`
}

export function writtenLine(number: number, at: Date, record: string, tails: DecisionTails): string {
  return `- D-${number} · ${stampOf(at)} — ${record}${tailsOf(tails)} · ${WRITER_MARKER}`
}

export function hasNoEnd(record: string, tails: DecisionTails): boolean {
  const decision = parseDecisions(writtenLine(1, new Date(0), record, tails)).decisions[0] ?? { ...tails, term: { until: tails.until, unread: false } }
  return decision.cards.length === 0 && decision.release === null && !decision.standing && decision.term.until === null && !decision.term.unread
}

export function noEndRefusal(command: string): string {
  return `the decision names no card, no release and no term, so nothing would end it; when it is a standing rule, mark it: ${command}; nothing written`
}

export interface DecisionRow {
  number: number
  text: string
  cards: number[]
  release: string | null
  standing: boolean
  until: string | null
  written: boolean
  recordedAt: string
}

export interface ProjectedDecisions {
  file: string
  refusals: string[]
}

export function withoutSource(text: string): string {
  return text.startsWith(`${OWNER_SOURCE} `) ? text.slice(OWNER_SOURCE.length + 1) : text
}

function heldLineSays(held: Decision | undefined, row: DecisionRow): held is Decision {
  return held !== undefined
    && held.supersededBy === null
    && withoutSource(boundText(held)) === withoutSource(row.text)
    && JSON.stringify(held.cards) === JSON.stringify(row.cards)
    && held.release === row.release
    && held.standing === row.standing
}

function renderedLine(row: DecisionRow): string {
  const words = row.text.replace(TRAILING_UNTIL, '')
  const at = new Date(row.recordedAt)
  return row.written
    ? writtenLine(row.number, at, `${OWNER_SOURCE} ${withoutSource(words)}`, row)
    : `- D-${row.number} · ${stampOf(at)} — ${words}${tailsOf(row)}`
}

function preambleOf(text: string): string {
  const lines = text.split(/\r?\n/)
  const first = lines.findIndex(line => LIST_START.test(line))
  const preamble = (first === -1 ? lines : lines.slice(0, first)).join('\n').trimEnd()
  return preamble === '' ? NEW_FILE_HEADER : `${preamble}\n`
}

export function projectDecisions(rows: readonly DecisionRow[], file: string): ProjectedDecisions {
  const projected = projectionOf(rows, file)
  const refusals = decisionsRefusals(projected)
  return { file: refusals.length === 0 ? projected : file, refusals }
}

function projectionOf(rows: readonly DecisionRow[], file: string): string {
  const held = new Map(parseDecisions(file).decisions.map(decision => [decision.number, decision]))
  const lines = [...rows].sort((a, b) => a.number - b.number).map((row) => {
    const line = held.get(row.number)
    return heldLineSays(line, row) ? line.text : renderedLine(row)
  })
  return `${preambleOf(file)}${lines.length === 0 ? '' : `\n${lines.join('\n')}\n`}`
}

export function decisionsFindings(text: string): string[] {
  return inForce(parseDecisions(text).decisions).flatMap((decision) => {
    const mention = CARD_MENTION.exec(decision.body)
    return decision.cards.length > 0 || mention === null ? [] : [`${PREFIX}D-${decision.number} on line ${decision.line}: names ${mention[0]} in its text without · card #N; a decision bound to a card carries the card tail, so it is spent when the card closes`]
  })
}

export function decisionCommand(words: string, cards: readonly number[] = []): string {
  return consumerDecisionCommand(words, cards)
}

export function checkoutDecisionCommand(words: string, cards: readonly number[] = []): string {
  return pnpmCommand(WRITER_MARKER, ...cards.map(card => `--card #${card}`), `"${OWNER_SOURCE} ${words}"`)
}

export interface OwnerWords {
  decisionId: number
  words: string
  cards: readonly number[]
  written: boolean
}

export interface DecisionsPort {
  inForce: () => readonly OwnerWords[]
}

export class InMemoryDecisions implements DecisionsPort {
  constructor(private readonly held: readonly OwnerWords[]) {}

  inForce(): readonly OwnerWords[] {
    return this.held
  }
}

export function inForceInText(text: string, now: Date): Decision[] {
  return inForce(parseDecisions(text).decisions, now)
}

export function inForceInProjection(busPath: string, read: (file: string) => string | null, now: Date): Decision[] {
  return inForceInText(read(decisionsFileOf(busPath)) ?? '', now)
}

export function decisionsOfProjection(text: string, now: Date): InMemoryDecisions {
  return new InMemoryDecisions(inForceInText(text, now).map(decision => ({ decisionId: decision.number, words: withoutSource(decision.body), cards: decision.cards, written: decision.written })))
}
