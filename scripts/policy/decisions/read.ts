import type { ScopedDecision } from '../../core/decisions/decision-tables.js'
import type { EventType } from '../../core/events/events.js'
import type { Decision } from './decisions.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { PR_OBSERVED, PR_OPENED } from '../../core/events/events.js'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { isFullSha } from '../../ports/identifier-shapes.js'
import { CARD_VARIABLE } from '../../ports/session.js'
import { calendarTerm, decisionsFileOf, decisionsFindings, decisionsRefusals, inForce, inForceInText, OWNER_SOURCE, parseDecisions, PREFIX, visibleToCard } from './decisions.js'

export const USAGE = `usage: ${pnpmCommand('decisions', '[<owner-decisions.md>]')}`

export const OWNER_EVEN_UNDER_THE_DECISION = 'R1'
export const ALLOW_MERGE = 'allow-merge'
export const CONTINUE_FIXES = 'continue-fixes'
const OWNER_PREFIX = `${OWNER_SOURCE.replace(/[[\]]/g, '\\$&')} `

export interface CleanUpdate {
  from: string
  to: string
}

export function namesPrAtHeadUnder(marker: string, text: string, pr: number, head: string): boolean {
  return new RegExp(`^(?:${OWNER_PREFIX})?${marker} PR #${pr} at ${head}(?![0-9a-f])`).test(text)
}

export function namesPrAtHead(text: string, pr: number, head: string): boolean {
  return namesPrAtHeadUnder(ALLOW_MERGE, text, pr, head)
}

interface HeadRow {
  head: string | null
}

export type EventsOfPr = (query: { types: readonly EventType[] }) => readonly HeadRow[]

export function headsOf(rows: readonly HeadRow[]): string[] {
  return rows.flatMap(row => row.head === null ? [] : [row.head])
}

export function observedHeadsOf(eventsOfPr: EventsOfPr): string[] {
  const heads = headsOf(eventsOfPr({ types: [PR_OPENED, PR_OBSERVED] }))
  return heads.filter((head, at) => at === 0 || heads[at - 1] !== head)
}

export function headsWithTheSameDiff(head: string, cleanUpdates: readonly CleanUpdate[]): string[] {
  const heads = [head]
  for (let current = head; ;) {
    const from = cleanUpdates.find(update => update.to === current)?.from
    if (from === undefined || heads.includes(from))
      return heads
    heads.push(from)
    current = from
  }
}

export function decisionUnder(marker: string, decisions: readonly ScopedDecision[], pr: number, head: string, cleanUpdates: readonly CleanUpdate[]): number | null {
  if (!isFullSha(head))
    return null
  const heads = headsWithTheSameDiff(head, cleanUpdates)
  return decisions.find(decision => heads.some(decided => namesPrAtHeadUnder(marker, decision.text, pr, decided)))?.decisionId ?? null
}

export function continueFixesDecisionOf(decisions: readonly ScopedDecision[], pr: number, head: string, cleanUpdates: readonly CleanUpdate[]): number | null {
  return decisionUnder(CONTINUE_FIXES, decisions, pr, head, cleanUpdates)
}

const TERM_IN_WORDS = /(?<![\p{L}\p{N}])до\s+(?<until>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z)(?![\p{L}\p{N}])/gu

export function termInWords(body: string): string | null {
  const named = new Set([...body.matchAll(TERM_IN_WORDS)].map(match => match.groups!.until!))
  const [until] = named
  return named.size === 1 && calendarTerm(until!) ? until! : null
}

export function withTermInWords(decision: Decision): Decision {
  if (decision.term.until !== null || decision.term.unread)
    return decision
  const until = termInWords(decision.body)
  return until === null ? decision : { ...decision, term: { until, unread: false } }
}

export interface DecisionsReadDeps {
  decisions: string
  exists: (file: string) => boolean
  read: (file: string) => string
  out: (line: string) => void
  err: (line: string) => void
  finding?: (line: string) => void
  card?: number | null
}

export function sessionCardOf(env: NodeJS.ProcessEnv): number | null {
  const card = env[CARD_VARIABLE]?.trim() ?? ''
  return /^[1-9]\d*$/.test(card) ? Number(card) : null
}

export function defaultDecisionsFile(): string {
  return decisionsFileOf(defaultBusPath())
}

export function inForceNumbered(file: string, read: (file: string) => string | null, number: number, now: Date): Decision | undefined {
  return inForceInText(read(file) ?? '', now).find(decision => decision.number === number)
}

export function runDecisionsRead(args: string[], deps: DecisionsReadDeps): number {
  if (args.length > 1 || args[0]?.startsWith('--')) {
    deps.err(`${PREFIX}${USAGE}`)
    return 2
  }
  const file = args[0] ?? deps.decisions
  if (!deps.exists(file)) {
    deps.err(`${PREFIX}no decisions at ${file}`)
    return 1
  }
  const text = deps.read(file)
  const refusals = decisionsRefusals(text)
  if (refusals.length > 0) {
    for (const line of refusals)
      deps.err(line)
    deps.err(`${PREFIX}${file} refused: ${refusals.length} refusals, no decision read`)
    return 1
  }
  const decisions = parseDecisions(text).decisions.map(withTermInWords)
  for (const decision of inForce(decisions).filter(each => visibleToCard(each, deps.card ?? null)))
    deps.out(decision.text)
  for (const line of decisionsFindings(text))
    deps.finding?.(line)
  return 0
}
