import type { BusEventDraft } from '../core/ports/bus-contract.js'
import type { CardBodyReads } from '../core/repositories/card-body-repository.js'
import type { MutationRepository, Survivor } from '../core/repositories/mutation-repository.js'
import { WITNESSES_HEADING } from '../../src/card/grammar.js'
import { bodySha } from '../../src/commands/intake/confirm.js'
import { CARD_DROPPED } from '../core/events/events.js'
import { mutationIdOf } from '../core/quality/mutation-record.js'

export const TAILS_ACTOR = 'worker:tails-to-records:by-hand'
export const READ_FROM_PROSE = 'review:prose'

const TAIL_CARD = /^card: #\d+ \S+-tail \[/
const PULL_OF_THE_REVIEW = /^Tail of card #\d+: the review of PR #(\d+) at ([0-9a-f]+) /
const ORIGIN_BY_HAND = /^(?:Review tail|Tail) of (?:card )?#(\d+)[^#\d][^#]*\bPR #(\d+)/
const REVIEWED = String.raw`^Tail of card #\d+: the review of PR #\S+ at \S+ recorded pass`
const ONLY_MUTATIONS = new RegExp(String.raw`${REVIEWED} (?:because every finding was a surviving mutation|with a surviving mutation|with surviving mutations(?: that escaped the card session's pre-push mutation run)?) \(D-638\)\. Kill (?:it|each one|each surviving mutation) with a test; the (?:finding|findings|mutations), word for word:$`)
const MUTATIONS_AND_BODY_NOTES = new RegExp(String.raw`${REVIEWED} because every finding was a surviving mutation or a note on the pull request body \(D-638\)\. Kill each surviving mutation with a test and settle each body note through the pull request body; the findings, word for word:$`)
const FIELD_LINE = /^(?:runs|Runs|witnesses|corrected|risk|seam|unclear): /
const BULLET = '- '
const LINE_BREAK = '\n'
const FILE_MENTION = /(?<![\w./-])(?:[\w.-]+\/)+[\w.-]+\.[a-z]+\b/g
const CODE_SPAN = /`[^`]*`/g
const ARROW_PAIR = /`([^`]+)`\s*(?:->|→|=>)\s*`([^`]*)`/g
const WORDED_PAIR = /\b(?:replac|chang|turn|mutat)(?:e|es|ed|ing|s)?\s+`([^`]+)`\s+(?:to|into|with|by)\s+`([^`]*)`/gi
const ARROW = /->|→|=>/g
const SURVIVES = /surviv/gi
const CUT_SHORT = '…'
const STARTS_WITH_A_SIGN = /^\s*(?:[=!]==?|&&|\|\||\?\?|[<>]=?)\s/
const WORD = /\w/
const SAYS_SOMETHING = /[\p{L}\p{N}]/u
const ROW_TEXTS = ['words', 'file', 'source', 'replacement'] as const

export interface NamedChange {
  file: string
  source: string
  replacement: string
}

export interface SurvivorRow extends NamedChange {
  card: number
  words: string
}

export interface CodeFiles {
  code: () => readonly string[]
  textOf: (file: string) => string | null
}

export interface PullOfTail {
  pr: number
  head: string
}

interface SeenPull {
  pr: number | null
  head: string | null
}

export interface TailsParts {
  bodies: Pick<CardBodyReads, 'texts' | 'parkedDepends'>
  hasStarted: (card: number) => boolean
  pullOf: (card: number) => PullOfTail | null
  ownerOf: (pr: number) => { card: number, release: string | null } | null
  moduleOf: (file: string) => string | null
  mutations: Pick<MutationRepository, 'survived' | 'record' | 'openRecords' | 'uncheckedRecords'>
  append: (event: BusEventDraft) => boolean
  together: (work: () => void) => void
  files: CodeFiles
  closedAs: string
  clock: () => Date
}

export type Settled
  = | { kind: 'record', words: string, id: string, survivor: Survivor, head: string, known: boolean }
    | { kind: 'gone', words: string, change: NamedChange }
    | { kind: 'unclear', words: string, why: string }

export interface TailOutcome {
  card: number
  settled: Settled[]
  otherWork: string[]
  closes: boolean
}

export interface TailsMoved {
  tails: TailOutcome[]
  unusedRows: SurvivorRow[]
  added: number
  closed: number[]
}

interface TailBody {
  findings: string[]
  otherWork: string[]
  onlyMutations: boolean
  pull: PullOfTail | null
  origin: OriginOfTail | null
}

interface OriginOfTail {
  card: number
  pr: number
}

type Place
  = | { kind: 'placed', file: string, line: number, source: string, replacement: string }
    | { kind: 'gone' }
    | { kind: 'unclear', why: string }

interface HoldingLine {
  file: string
  line: number
  text: string
}

export function tailBodyOf(text: string): TailBody {
  const lines = text.split(LINE_BREAK).map(line => line.trimEnd())
  const start = lines.indexOf('')
  const body: TailBody = { findings: [], otherWork: [], onlyMutations: false, pull: null, origin: null }
  let open: string[] | null = null
  let insideWitnesses = false
  for (const line of start === -1 ? [] : lines.slice(start)) {
    const pull = PULL_OF_THE_REVIEW.exec(line)
    if (pull !== null)
      body.pull = { pr: Number(pull[1]), head: pull[2]! }
    const origin = ORIGIN_BY_HAND.exec(line)
    if (origin !== null)
      body.origin ??= { card: Number(origin[1]), pr: Number(origin[2]) }
    if (line === '') {
      open = null
      insideWitnesses = false
    }
    else if (line === WITNESSES_HEADING) {
      open = null
      insideWitnesses = true
    }
    else if (insideWitnesses) {
      continue
    }
    else if (line.startsWith(BULLET)) {
      body.findings.push(line.slice(BULLET.length))
      open = body.findings
    }
    else if (open === body.findings) {
      body.findings.push(`${body.findings.pop()}${LINE_BREAK}${line}`)
    }
    else if (ONLY_MUTATIONS.test(line)) {
      body.onlyMutations = true
    }
    else if (!MUTATIONS_AND_BODY_NOTES.test(line) && !FIELD_LINE.test(line)) {
      body.otherWork.push(open === body.otherWork ? `${body.otherWork.pop()}${LINE_BREAK}${line}` : line)
      open = body.otherWork
    }
  }
  return body
}

export function pullLeftBy(rows: readonly SeenPull[], observed: () => readonly SeenPull[]): PullOfTail | null {
  const last = rows.at(-1)
  if (last === undefined || last.pr === null)
    return null
  const head = last.head ?? observed().filter(seen => seen.pr === last.pr && seen.head !== null).at(-1)?.head ?? null
  return head === null ? null : { pr: last.pr, head }
}

function countOf(pattern: RegExp, text: string): number {
  return [...text.matchAll(pattern)].length
}

export function changeInProse(words: string, onlyMutations: boolean): NamedChange | null {
  const pairs = [...words.matchAll(ARROW_PAIR), ...words.matchAll(WORDED_PAIR)]
  const [pair] = pairs
  if (words.includes(LINE_BREAK) || pair === undefined || pairs.length > 1)
    return null
  const around = words.replace(pair[0], () => ' ')
  const files = [...around.matchAll(FILE_MENTION)].map(([file]) => file)
  const [file] = files
  if (file === undefined || files.length > 1)
    return null
  const otherCode = [...around.matchAll(CODE_SPAN)].filter(([span]) => !span.startsWith(`\`${file}`))
  const survivals = countOf(SURVIVES, around)
  const saysItSurvives = survivals === 1 || (survivals === 0 && onlyMutations)
  if (!saysItSurvives || otherCode.length > 0 || countOf(ARROW, around) > 0)
    return null
  return { file, source: pair[1]!, replacement: pair[2]! }
}

function linesHolding(files: CodeFiles, file: string, source: string): HoldingLine[] {
  return (files.textOf(file) ?? '').split(LINE_BREAK).flatMap((text, at) => text.includes(source) ? [{ file, line: at + 1, text }] : [])
}

function cutsAWord(text: string, at: number, source: string): boolean {
  const joins = (left: string | undefined, right: string | undefined): boolean => WORD.test(left ?? '') && WORD.test(right ?? '')
  return joins(text[at - 1], source[0]) || joins(source.at(-1), text[at + source.length])
}

function changedOn({ file, line, text }: HoldingLine, { source, replacement }: NamedChange): Place {
  const at = text.indexOf(source)
  if (text.lastIndexOf(source) !== at)
    return { kind: 'unclear', why: `the source text stands more than once on ${file}:${line}` }
  if (cutsAWord(text, at, source))
    return { kind: 'unclear', why: `the source text is only a part of a word on ${file}:${line}` }
  if (source === replacement)
    return { kind: 'unclear', why: 'the replacement is the source text itself' }
  return { kind: 'placed', file, line, source: text, replacement: text.slice(0, at) + replacement + text.slice(at + source.length) }
}

export function placeOf(files: CodeFiles, change: NamedChange): Place {
  const { file, source, replacement } = change
  if (source.trim() === '' || source.includes(LINE_BREAK) || source.includes(CUT_SHORT))
    return { kind: 'unclear', why: 'the source text is empty, cut short or longer than one line' }
  if (replacement.includes(CUT_SHORT) || (STARTS_WITH_A_SIGN.test(replacement) && !STARTS_WITH_A_SIGN.test(source)))
    return { kind: 'unclear', why: 'the replacement is cut short' }
  const named = linesHolding(files, file, source)
  const holding = named.length > 0 ? named : files.code().filter(other => other !== file).flatMap(other => linesHolding(files, other, source))
  const [only] = holding
  if (only === undefined)
    return { kind: 'gone' }
  if (holding.length > 1)
    return { kind: 'unclear', why: named.length > 0 ? `the source text stands on ${named.length} lines of ${file}` : `the source text left ${file} and stands on ${holding.length} lines of other files` }
  return changedOn(only, change)
}

function isRowOf(row: SurvivorRow, card: number, words: string): boolean {
  return row.card === card && row.words.trim() === words.trim()
}

function standsOnceIn(paragraphs: readonly string[], words: string): boolean {
  return paragraphs.reduce((times, paragraph) => times + paragraph.split(words).length - 1, 0) === 1
}

function unquotedOf(paragraph: string, quotes: readonly string[]): string[] {
  const quoted = quotes.flatMap((words) => {
    const from = paragraph.indexOf(words)
    return from === -1 ? [] : [{ from, to: from + words.length }]
  }).sort((left, right) => left.from - right.from)
  const left: string[] = []
  let at = 0
  for (const { from, to } of quoted) {
    left.push(paragraph.slice(at, Math.max(at, from)))
    at = Math.max(at, to)
  }
  return [...left, paragraph.slice(at)].map(text => text.trim()).filter(text => SAYS_SOMETHING.test(text))
}

class TailReader {
  constructor(private readonly parts: TailsParts, private readonly rows: readonly SurvivorRow[]) {}

  read(card: number, text: string, depends: number | null): TailOutcome {
    const body = tailBodyOf(text)
    const parent = body.origin?.card ?? depends
    const pull = body.pull ?? this.pullOfParent(parent, body.origin)
    const ofFindings = body.findings.flatMap((words) => {
      const rows = this.rows.filter(row => isRowOf(row, card, words))
      const changes = rows.length > 0 ? rows : [changeInProse(words, body.onlyMutations)]
      return changes.map(change => this.settle(words, change, pull, parent))
    })
    const quoting = this.rows.filter(row => row.card === card && !body.findings.some(words => isRowOf(row, card, words)) && standsOnceIn(body.otherWork, row.words.trim()))
    const settled = [...ofFindings, ...quoting.map(row => this.settle(row.words, row, pull, parent))]
    const otherWork = body.otherWork.flatMap(paragraph => unquotedOf(paragraph, quoting.map(({ words }) => words.trim())))
    const closes = settled.length > 0 && otherWork.length === 0 && settled.every(({ kind }) => kind !== 'unclear')
    return { card, settled, otherWork, closes }
  }

  private pullOfParent(parent: number | null, origin: OriginOfTail | null): PullOfTail | null {
    const pull = parent === null ? null : this.parts.pullOf(parent)
    return origin === null || pull?.pr === origin.pr ? pull : null
  }

  private settle(words: string, change: NamedChange | null, pull: PullOfTail | null, parent: number | null): Settled {
    if (change === null)
      return { kind: 'unclear', words, why: 'the words do not name one file, one source text and one replacement' }
    const place = placeOf(this.parts.files, change)
    if (place.kind === 'unclear')
      return { kind: 'unclear', words, why: place.why }
    if (place.kind === 'gone')
      return { kind: 'gone', words, change: { file: change.file, source: change.source, replacement: change.replacement } }
    const owner = pull === null ? null : this.parts.ownerOf(pull.pr)
    const card = owner?.card ?? parent
    if (pull === null || card === null)
      return { kind: 'unclear', words, why: 'the card names no pull request that left the survivor' }
    const { file, line, source, replacement } = place
    const survivor: Survivor = { file, line, operator: READ_FROM_PROSE, source, replacement, card, pr: pull.pr, release: owner?.release ?? null, module: this.parts.moduleOf(file) }
    const known = this.knownIdOf(survivor)
    return { kind: 'record', words, id: known ?? mutationIdOf(survivor), survivor, head: pull.head, known: known !== null }
  }

  private knownIdOf(survivor: Survivor): string | null {
    const { mutations } = this.parts
    const id = mutationIdOf(survivor)
    if (mutations.record(id) !== null)
      return id
    const same = [...mutations.openRecords(), ...mutations.uncheckedRecords()].find(({ file, source, replacement }) => file === survivor.file && source === survivor.source && replacement === survivor.replacement)
    return same === undefined ? null : mutationIdOf(same)
  }
}

export function closingReason(settled: readonly Settled[]): string {
  const ids = [...new Set(settled.flatMap(finding => finding.kind === 'record' ? [finding.id] : []))]
  const gone = settled.filter(({ kind }) => kind === 'gone').length
  const records = ids.length === 0 ? [] : [`superseded by the mutation records ${ids.join(', ')}`]
  const left = gone === 0 ? [] : [`findings whose code is gone: ${gone}`]
  return [...records, ...left].join('; ')
}

function writeTail(parts: TailsParts, { card, settled, closes }: TailOutcome, text: string, moved: TailsMoved): void {
  const ts = parts.clock().toISOString()
  parts.together(() => {
    for (const finding of settled) {
      if (finding.kind === 'record' && !finding.known)
        moved.added += Number(parts.mutations.survived(ts, TAILS_ACTOR, finding.head, finding.survivor))
    }
    if (!closes)
      return
    const payload = { from: null, to: parts.closedAs, bodySha: bodySha(text), reason: closingReason(settled) }
    if (parts.append({ ts, type: CARD_DROPPED, actor: TAILS_ACTOR, cardId: card, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${card}:${parts.closedAs}:tails-to-records`, payload, legacy: false }))
      moved.closed.push(card)
  })
}

export function moveTails(parts: TailsParts, { write, rows }: { write: boolean, rows: readonly SurvivorRow[] }): TailsMoved {
  const parked = parts.bodies.parkedDepends()
  const reader = new TailReader(parts, rows)
  const moved: TailsMoved = { tails: [], unusedRows: [], added: 0, closed: [] }
  for (const { card, text } of parts.bodies.texts()) {
    const depends = parked.get(card)
    if (!TAIL_CARD.test(text) || depends === undefined || parts.hasStarted(card))
      continue
    const outcome = reader.read(card, text, depends[0] ?? null)
    moved.tails.push(outcome)
    if (write)
      writeTail(parts, outcome, text, moved)
  }
  moved.unusedRows = rows.filter(row => !moved.tails.some(({ card, settled }) => settled.some(({ words }) => isRowOf(row, card, words))))
  return moved
}

function rowFaults(row: unknown, at: number): string[] {
  if (row === null || typeof row !== 'object')
    return [`row ${at + 1} is not an object`]
  const value = row as Record<string, unknown>
  const missing = ROW_TEXTS.filter(key => typeof value[key] !== 'string' || (key !== 'replacement' && String(value[key]).trim() === ''))
  return [...(Number.isInteger(value.card) ? [] : ['card']), ...missing].map(key => `row ${at + 1} has no ${key}`)
}

export function rowsOf(text: string): SurvivorRow[] {
  const rows = JSON.parse(text) as unknown
  if (!Array.isArray(rows))
    throw new Error('the rows are not a list')
  const faults = rows.flatMap(rowFaults)
  if (faults.length > 0)
    throw new Error(faults.join('; '))
  return rows as SurvivorRow[]
}

function settledLine(card: number, finding: Settled): string {
  switch (finding.kind) {
    case 'record':
      return `#${card} ${finding.known ? 'already a record' : 'record'} ${finding.id} at ${finding.survivor.file}:${finding.survivor.line}: ${finding.words}`
    case 'gone':
      return `#${card} gone, \`${finding.change.source}\` stands in no code file: ${finding.words}`
    case 'unclear':
      return `#${card} needs a row, ${finding.why}: ${finding.words}`
  }
}

function endLine({ card, settled, closes }: TailOutcome, write: boolean): string {
  if (!closes)
    return `#${card} stays open`
  return `#${card} ${write ? 'closed' : 'would close'}: ${closingReason(settled)}`
}

export function movedLines({ tails, unusedRows, added, closed }: TailsMoved, write: boolean): string[] {
  return [
    ...tails.flatMap(tail => [
      ...tail.settled.map(finding => settledLine(tail.card, finding)),
      ...tail.otherWork.map(line => `#${tail.card} asks for other work, or names a survivor that needs a row: ${line}`),
      endLine(tail, write),
    ]),
    ...unusedRows.map(({ card, words }) => `the row of #${card} matches no finding and no words that stand once in a tail that never started: ${words}`),
    write
      ? `${tails.length} tails read, ${added} records written, ${closed.length} cards closed`
      : `${tails.length} tails read, ${tails.filter(({ closes }) => closes).length} would close; nothing is written without --write`,
  ]
}
