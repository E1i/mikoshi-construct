import type { ContinueMode } from '../../../src/card/task-file.js'
import type { ExitReason } from '../../core/session/places.js'
import { Buffer } from 'node:buffer'
import { existsSync, readFileSync } from 'node:fs'
import { EDIT_MAP_FIELD, EDIT_MAP_HEADING, editMapSection } from '../../core/session/handoff-fields.js'
import { eddiesJournalPath } from '../../core/session/places.js'
import { HANDOFF_LIMIT, handoffBytes, IN_FLIGHT_LABEL, labelsOf, missingFields, PREFIX, PREV_LABEL, refusal, reportRefusals } from '../../window/handoff-check.js'

export { CONTINUE_PROMPT } from '../../core/session/handoff-fields.js'

export const MAX_RESTARTS = 3
export const HANDOFF_INVALID = 'handoff-invalid'
export const BOUNDARY_LINE = /^boundary:\s*\S/m

export interface SessionEvidence {
  exit: number | null
  closed: boolean
  stopped: boolean
  refused: boolean
  question: boolean
  boundary: boolean
  warned: boolean
}

export function exitReason(evidence: SessionEvidence): ExitReason {
  if (evidence.closed)
    return 'closed'
  if (evidence.stopped)
    return 'eddies-stop'
  if (evidence.refused)
    return 'guard-refusal'
  if (evidence.question)
    return 'owner-question'
  if (evidence.boundary && evidence.exit === 0)
    return 'boundary'
  if (evidence.warned && evidence.exit === 0)
    return 'eddies-warn'
  return 'ended'
}

const CONTINUED_REASONS: ReadonlySet<ExitReason> = new Set(['boundary', 'eddies-warn'])

export function continues(mode: ContinueMode, reason: ExitReason, restarts: number, handoff: string): boolean {
  return mode === 'auto' && CONTINUED_REASONS.has(reason) && restarts < MAX_RESTARTS && continuationRefusal(handoff) === null
}

export const NO_EDIT_MAP = 'the session recorded no edit map the check accepts; open first the code the next step changes'

function holdsEditMap(text: string): boolean {
  return editMapSection(text.split('\n'))?.valid ?? false
}

function editMapAnswered(handoff: string): boolean {
  const own = sessionWrittenPart(handoff)
  return holdsEditMap(own) || handoff.slice(own.length).includes(`\n${EDIT_MAP_HEADING}\n${NO_EDIT_MAP}\n`)
}

export function continuationRefusal(handoff: string, owesEditMap = false): string | null {
  const refusals = [...reportRefusals(handoff), ...(owesEditMap && !editMapAnswered(handoff) ? refusal([EDIT_MAP_FIELD]) : [])]
  return refusals.length === 0 ? null : `${HANDOFF_INVALID}: ${refusals.join('; ')}`
}

interface EddiesEntry {
  event?: unknown
  hook?: unknown
  level?: unknown
  session_id?: unknown
}

export interface EddiesEvidence extends Pick<SessionEvidence, 'warned' | 'stopped' | 'refused'> {
  atContextLine: boolean
}

const CONTEXT_LEVEL = 'session-context'
const SPEND_LEVEL = 'session-spend'
const CONTEXT_LINE_EVENT = 'context-line'

function entriesOf(text: string): EddiesEntry[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as EddiesEntry | null
      return entry !== null && typeof entry === 'object' ? [entry] : []
    }
    catch {
      return []
    }
  })
}

export function eddiesEvidence(journal: string, session: string): EddiesEvidence {
  const own = entriesOf(journal).filter(entry => entry.session_id === session)
  return {
    warned: own.some(entry => entry.event === 'budget-warn'),
    atContextLine: own.some(entry => entry.event === CONTEXT_LINE_EVENT || (entry.event === 'budget-warn' && entry.level === CONTEXT_LEVEL)),
    stopped: own.some(entry => entry.event === 'budget-stop'),
    refused: own.some(entry => entry.event === 'unread' && entry.hook === 'eddies-guard'),
  }
}

export function reachedContextLine(worktree: string, session: string): boolean {
  const journal = eddiesJournalPath(worktree)
  return existsSync(journal) && eddiesEvidence(readFileSync(journal, 'utf8'), session).atContextLine
}

export function stoppedOnSpend(worktree: string, session: string): boolean {
  const journal = eddiesJournalPath(worktree)
  return existsSync(journal) && entriesOf(readFileSync(journal, 'utf8')).some(entry => entry.session_id === session && entry.event === 'budget-stop' && entry.level === SPEND_LEVEL)
}

const STOP_REASON_TEXT = /^stop reason:[ \t]*(\S.*)$/m

export function reportedStopReason(report: string | null): string | null {
  return report === null ? null : STOP_REASON_TEXT.exec(sessionWrittenPart(report))?.[1].trim() ?? null
}

export const BUILT_HANDOFF_HEADING = '## the handoff the bus built'

const SMALLEST_PART_BYTES = 100
const MOST_BYTES_WRITTEN_PER_KEPT_BYTE = 4
const ANY_LINE_BREAK = /\r\n?|[\n\p{Zl}\p{Zp}]/u
const PARTIAL_LAST_WORD = /(?<=\s)\S{1,100}$/
const QUOTE = '> '
const QUOTES_FOLLOW = 'quoted by the bus:'
const CLOSING_LINE = /^(?:(?:window-)?question:|Report:|verification:|(?:PR #\d+|no PR)\s*$|\s*(?:`{3,}|~{3,})\s*question(?![\w-]))/i
const STOP_HEADING = /^#{1,6} +STOP\b/
const CUT_NOTE = /^> \.\.\. the end of the session's text is cut: kept \d+ of (\d+) bytes$/
const QUEUE_LABEL = 'queue'
const SINGLE_LABELS: ReadonlySet<string> = new Set([QUEUE_LABEL, IN_FLIGHT_LABEL, PREV_LABEL])

export interface SessionLeftovers {
  cardId: number
  session: string
  report: string | null
  diff: string
  body: string | null
  steps: readonly string[] | null
  owesEditMap: boolean
}

interface SessionText {
  text: string
  bytes: number
  cutNote: string | null
}

interface EvidencePart {
  name: string
  text: string
  whole: string
}

function firstBytes(text: string, limit: number): string {
  return Buffer.from(text).subarray(0, limit).toString().replace(/�+$/, '')
}

function quoted(text: string): string {
  return text.split(ANY_LINE_BREAK).map(line => `${QUOTE}${line}`).join('\n')
}

function labelOpenedBy(line: string): string | null {
  return labelsOf(line)[0] ?? null
}

function quotingLines(lines: readonly string[], quotes: (line: string, at: number) => boolean): string[] {
  let open: string | null = null
  return lines.flatMap((line, at) => {
    if (!quotes(line, at)) {
      open = labelOpenedBy(line) ?? open
      return [line]
    }
    const insideTheQueue = open === QUEUE_LABEL
    if (insideTheQueue)
      open = null
    return insideTheQueue ? [QUOTES_FOLLOW, `${QUOTE}${line}`] : [`${QUOTE}${line}`]
  })
}

function queueAccepted(lines: readonly string[], at: number): boolean {
  const next = lines.findIndex((line, index) => index > at && labelOpenedBy(line) !== null)
  const block = lines.slice(at, next < 0 ? lines.length : next).join('\n')
  return missingFields(block).every(field => field.label !== QUEUE_LABEL) && reportRefusals(block).every(refusal => !refusal.startsWith(`${PREFIX}${QUEUE_LABEL}:`))
}

function refusedLines(lines: readonly string[]): ReadonlySet<number> {
  const missing = new Set(missingFields(lines.join('\n')).map(field => field.label))
  const held = new Set<string>()
  const refused = new Set<number>()
  let stops = 0
  for (const [at, line] of lines.entries()) {
    const label = labelOpenedBy(line)
    if (STOP_HEADING.test(line))
      stops += 1
    const secondStop = STOP_HEADING.test(line) && stops > 1
    const repeated = label !== null && held.has(label)
    const badQueue = label === QUEUE_LABEL && !repeated && !queueAccepted(lines, at)
    if (secondStop || repeated || badQueue || (label !== null && missing.has(label)))
      refused.add(at)
    else if (label !== null && SINGLE_LABELS.has(label))
      held.add(label)
  }
  return refused
}

function withRefusedLinesQuoted({ text, cutNote }: SessionText): string {
  const written = [...text.split(ANY_LINE_BREAK), ...(cutNote === null ? [] : [cutNote])]
  const lines = quotingLines(written, line => CLOSING_LINE.test(line) || line === cutNote)
  const refused = refusedLines(lines)
  return quotingLines(lines, (_line, at) => refused.has(at)).join('\n')
}

function sessionTextOf(report: string | null): SessionText {
  const written = report === null ? '' : sessionWrittenPart(report)
  if (written.trim() === '')
    return { text: '', bytes: 0, cutNote: null }
  const lines = written.split('\n')
  const cutBefore = CUT_NOTE.exec(lines.at(-1)!)
  return cutBefore === null
    ? { text: written, bytes: Buffer.byteLength(written), cutNote: null }
    : { text: lines.slice(0, -1).join('\n'), bytes: Number(cutBefore[1]), cutNote: cutBefore[0].slice(QUOTE.length) }
}

function cutAtAWord(text: string, limit: number): string {
  if (Buffer.byteLength(text) <= limit)
    return text
  return firstBytes(text, limit).replace(PARTIAL_LAST_WORD, '').trimEnd()
}

function placesWithin(map: readonly string[], limit: number): string {
  const fitting = map.filter((_, at) => Buffer.byteLength(map.slice(0, at + 1).join('\n')) <= limit)
  return holdsEditMap(fitting.join('\n')) ? fitting.join('\n') : ''
}

function cutBesideTheEditMap(text: string, limit: number): string {
  const plain = cutAtAWord(text, limit)
  const lines = text.split('\n')
  const section = editMapSection(lines)
  if (section === null || !section.valid)
    return plain
  const written = lines.slice(section.from, section.to)
  const whole = written.join('\n')
  if (plain.includes(whole))
    return plain
  const rest = [...lines.slice(0, section.from), ...lines.slice(section.to)].join('\n')
  const besideTheRest = limit - Math.min(Buffer.byteLength(`${rest}\n`), Math.floor(limit / 2))
  const map = Buffer.byteLength(whole) <= limit ? whole : placesWithin(written, besideTheRest)
  if (map === '')
    return plain
  const cut = cutAtAWord(rest, Math.max(0, limit - Buffer.byteLength(`\n${map}`)))
  return cut === '' ? map : `${cut}\n${map}`
}

function cutTo(own: SessionText, limit: number): SessionText {
  if (Buffer.byteLength(own.text) <= limit)
    return own
  const text = cutBesideTheEditMap(own.text, limit)
  return { ...own, text, cutNote: `... the end of the session's text is cut: kept ${Buffer.byteLength(text)} of ${own.bytes} bytes` }
}

const HINTS: Readonly<Record<string, string>> = {
  'done': '; the tree diff is what it left',
  'not done': '; compare the card body with the tree diff',
  'next task': '; compare the card body with the tree diff, finish what the card still asks, then write the shift report',
  'local decisions': '; read them from the diff',
}

function whyTheBusFills(label: string, text: string, cut: boolean): string {
  const refused = text.split('\n').some(line => line.startsWith(QUOTE) && labelOpenedBy(line.slice(QUOTE.length)) === label)
  if (refused)
    return 'the check refused this field as the session wrote it; read it at its quoted line above'
  return cut ? 'not in the part of the session\'s text kept above' : 'not recorded by the session'
}

function filledField(left: SessionLeftovers, label: string, text: string, cut: boolean): string {
  const known: Readonly<Record<string, string>> = {
    'current card': `#${left.cardId}`,
    [QUEUE_LABEL]: `#${left.cardId}`,
    'decisions': 'none',
    'intake tokens': 'none',
    'stop reason': `session ${left.session} stopped at the context warn with no valid handoff, so the bus built this one`,
    'continue when': 'now, in this fresh session',
  }
  return `${label}: ${known[label] ?? `${whyTheBusFills(label, text, cut)}${HINTS[label] ?? ''}`}`
}

function headOf(left: SessionLeftovers, own: SessionText): string {
  const kept = withRefusedLinesQuoted(own)
  return [
    ...(kept === '' ? [] : [kept]),
    BUILT_HANDOFF_HEADING,
    ...(kept === '' ? ['the session left no report'] : []),
    ...missingFields(kept).map(field => filledField(left, field.label, kept, own.cutNote !== null)),
    ...(left.owesEditMap && !holdsEditMap(kept) ? [EDIT_MAP_HEADING, NO_EDIT_MAP] : []),
    '',
  ].join('\n')
}

function fittedHead(left: SessionLeftovers, own: SessionText, room: number, limit: number): string {
  const kept = cutTo(own, limit)
  const head = headOf(left, kept)
  const over = handoffBytes(head) - room
  if (over <= 0 || limit === 0)
    return head
  const step = Math.ceil(over / MOST_BYTES_WRITTEN_PER_KEPT_BYTE)
  return fittedHead(left, own, room, Math.max(0, handoffBytes(kept.text) - step))
}

function leftOut({ name, whole }: EvidencePart): string {
  return `## ${name}: left out, read it whole in ${whole}\n`
}

function fittedPart(part: EvidencePart, room: number): string {
  const text = `${quoted(part.text)}\n`
  const heading = `## ${part.name}\n`
  if (handoffBytes(heading + text) <= room)
    return heading + text
  const cutLine = `\n${QUOTE}... cut here, read it whole in ${part.whole}\n`
  const forText = room - handoffBytes(heading + cutLine)
  return forText < SMALLEST_PART_BYTES ? leftOut(part) : `${heading}${firstBytes(text, forText)}${cutLine}`
}

export function sessionWrittenPart(report: string): string {
  const lines = report.split('\n')
  const built = lines.indexOf(BUILT_HANDOFF_HEADING)
  return built < 0 ? report : lines.slice(0, built).join('\n')
}

export function builtHandoff(left: SessionLeftovers): string {
  const parts: readonly EvidencePart[] = [
    { name: 'last steps of the session', text: left.steps === null ? 'the transcript of the session cannot be read' : left.steps.join('\n'), whole: 'the transcript of the session' },
    { name: 'tree diff', text: left.diff, whole: 'the tree' },
    { name: 'card body', text: left.body ?? 'the bus holds no card body', whole: 'the task' },
  ]
  const own = sessionTextOf(left.report)
  const room = HANDOFF_LIMIT - handoffBytes(parts.map(leftOut).join(''))
  const head = fittedHead(left, own, room, Math.min(room, handoffBytes(own.text)))
  return parts.reduce((built, part, at) => {
    const kept = handoffBytes(parts.slice(at + 1).map(leftOut).join(''))
    return `${built}${fittedPart(part, HANDOFF_LIMIT - handoffBytes(built) - kept)}`
  }, head)
}
