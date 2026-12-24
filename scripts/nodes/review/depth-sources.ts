import type { DatabaseSync } from 'node:sqlite'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { BusEventDraft, BusLease } from '../../core/bus-contract.js'
import type { EventType, PayloadKey } from '../../core/events.js'
import type { CardBodyReader } from '../../intake/parking-reads.js'
import type { Backoff } from '../../ports/git.js'
import type { spawnedIdentity } from '../../ports/process-table.js'
import type { reviewCandidates } from '../../supervisor/derive-queues.js'
import type { CardDiffSource } from './carried-verdict.js'
import type { CardScope, DepthSources, ReviewedTask, ReviewPlanner, VisualSources } from './review-depth.js'
import type { ProvenWitness } from './reviewer.js'
import type { UnstartedTail, UnstartedTails } from './tail-card.js'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { layerMasksOf, runsOf } from '../../../src/card/grammar.js'
import { parseParkingFile } from '../../../src/card/parking.js'
import { geometryWitnessOf } from '../../../src/card/visual-only.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { busCheckCatalog, cardReadingOf } from '../../ci/card-runs.js'
import { CAPABILITIES, declaredCapabilities } from '../../ci/sandbox-failing.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_FELL, CARD_STARTED, CARD_STOPPED, MERGE_DONE, PR_OPENED, SCOPE_WIDENED, WITNESS_RECORDED } from '../../core/events.js'
import { predict } from '../../policy/morse/predict.js'
import { createdPaths } from '../../policy/touch-scope.js'
import { portGit as git, GIT_BACKOFF, syncThroughPort } from '../../ports/git.js'
import { CONCEPT_WIDENING_REASON } from '../launch/tree-pr-widening.js'
import { gitVisualSources, planReview } from './review-depth.js'
import { TAIL_ACTOR, TAIL_SOURCE } from './tail-card.js'

const MAIN = 'origin/main'

const ANY_CARD = 'any'

export interface ReviewSliceRow<K extends string> {
  id: number
  card: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface ReviewSlices {
  where: (filter: { card?: number | typeof ANY_CARD, actor?: string }) => ReviewSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'last') => ReviewSliceRow<K>[]
}

export interface SliceBus {
  slicesOf: (db: DatabaseSync) => ReviewSlices
}

export interface ReadOnlyOpener {
  openReadOnly: (file: string) => DatabaseSync
}

export type ReviewTask = ReturnType<typeof reviewCandidates>[number]

export type Lease = BusLease<ReviewTask['queue']>

export interface AppendBus {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
}

type BusWrite = <T>(write: (db: DatabaseSync) => T) => T

interface ReviewChildRun {
  actor: string
  taskKey: string
  kind: string
  tree: string | null
}

export interface ReviewChildLog {
  around: (run: ReviewChildRun, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>) => Promise<number>
}

export interface ReviewStartBus extends AppendBus {
  RENEW_MS: number
  ChildLog: new (write: BusWrite, identity: ReturnType<typeof spawnedIdentity>, clock: () => Date, env: NodeJS.ProcessEnv) => ReviewChildLog
  busWriteAt: (busPath: string) => BusWrite
  defaultPath: () => string
  isStaleLease: (error: unknown) => boolean
  open: (busPath: string) => DatabaseSync
  renewLease: (db: DatabaseSync, ts: string, lease: Lease) => void
}

export interface WitnessBus extends SliceBus {
  reviewInputOfKey: (key: string) => { cardBody: string | null } | undefined
}

export interface VisualBus extends WitnessBus, ReadOnlyOpener {
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, card: string) => string
}

export type GitRun = (repo: string, args: string[]) => string

function fetchPr(run: GitRun, repo: string, pr: number, backoff: Backoff): void {
  syncThroughPort(run, repo, ['fetch', '--quiet', 'origin', 'main', `pull/${pr}/head`], backoff)
}

export type WidenedReader = (cardId: number) => string[]

export const NOTHING_WIDENED: WidenedReader = () => []

function pathsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((file): file is string => typeof file === 'string') : []
}

function latestAdmissionWithBody(read: ReviewSlices): number | null {
  const admissions = read.slice(CARD_ADMITTED, ['text', 'textSha'])
  const withBody = admissions.filter(({ fields }) => typeof fields.text === 'string' && typeof fields.textSha === 'string')
  return withBody.at(-1)?.id ?? null
}

export function widenedOnTheLatestAdmission(bus: SliceBus, db: DatabaseSync, cardId: number): string[] {
  const read = bus.slicesOf(db).where({ card: cardId })
  const admission = latestAdmissionWithBody(read)
  if (admission === null)
    return []
  return read.slice(SCOPE_WIDENED, ['paths', 'admission']).filter(event => event.fields.admission === admission).flatMap(event => pathsOf(event.fields.paths))
}

export function widenedByTheReview(bus: SliceBus, db: DatabaseSync, ts: string, { cardId, pr, head, actor }: ReviewedTask, paths: readonly string[]): BusEventDraft[] {
  const admission = latestAdmissionWithBody(bus.slicesOf(db).where({ card: cardId }))
  if (admission === null || paths.length === 0)
    return []
  return [{ ts, type: SCOPE_WIDENED, actor, cardId, pr, head, dedupeKey: `${SCOPE_WIDENED}:review:${pr}:${head}:${admission}`, payload: { paths: [...paths], admission, detail: CONCEPT_WIDENING_REASON }, legacy: false }]
}

const [, PROCESS_TABLE] = CAPABILITIES

const WITNESS_GREEN = 'green'

const WITNESSES_LINE = 'witnesses: '

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

function cardWitnesses(card: string | null): ProvenWitness[] {
  const line = (card ?? '').split('\n').find(text => text.startsWith(WITNESSES_LINE))
  if (line === undefined)
    return []
  try {
    const list = JSON.parse(line.slice(WITNESSES_LINE.length)) as unknown
    return Array.isArray(list)
      ? list.flatMap((item: Record<string, unknown> | null) => item !== null && isText(item.id) && isText(item.run) && isText(item.test) ? [{ id: item.id, run: item.run, test: item.test }] : [])
      : []
  }
  catch {
    return []
  }
}

function witnessGreenOnHead(bus: WitnessBus, db: DatabaseSync, lease: ReviewedTask): boolean {
  if (lease.head === null)
    return false
  const latest = bus.slicesOf(db).where({ card: lease.cardId }).slice(WITNESS_RECORDED, ['verdict', 'cardBody']).filter(event => event.head === lease.head).at(-1)
  if (latest?.fields.verdict !== WITNESS_GREEN)
    return false
  const cardBody = bus.reviewInputOfKey(lease.taskKey)?.cardBody ?? null
  return cardBody === null || latest.fields.cardBody === cardBody
}

export type TestSource = (head: string, file: string) => string | null

export function gitCardDiff(repo: string, run: GitRun = git): CardDiffSource {
  return (head) => {
    const base = run(repo, ['merge-base', MAIN, head]).trim()
    return createHash('sha256').update(run(repo, ['diff', '--no-renames', '--raw', '--no-abbrev', '-z', base, head])).digest('hex')
  }
}

export function gitTestSource(repo: string, run: GitRun = git): TestSource {
  return (head, file) => {
    try {
      return run(repo, ['show', `${head}:${file}`])
    }
    catch {
      return null
    }
  }
}

const TEST_FILE = /^[\w./@-]+\.(?:test|spec)\.[cm]?[jt]sx?$/

const TEST_CALL = /\b(describe|it|test)((?:\.\w+)*)\(\s*(['"`])((?:\\.|(?!\3)[^\\])*)\3/g

const ESCAPED = /\\(.)/g

const QUOTES = new Set(['\'', '"', '`'])

const OPENING = new Set(['(', '[', '{'])

const CLOSING = new Set([')', ']', '}'])

interface TestCall { title: string, suite: boolean, start: number, end: number }

function skipQuoted(source: string, from: number): number {
  const quote = source[from]
  let at = from + 1
  while (at < source.length && source[at] !== quote)
    at += source[at] === '\\' ? 2 : 1
  return at + 1
}

function skipComment(source: string, from: number): number {
  if (source.startsWith('//', from)) {
    const end = source.indexOf('\n', from)
    return end === -1 ? source.length : end
  }
  const end = source.indexOf('*/', from + 2)
  return end === -1 ? source.length : end + 2
}

function withoutComments(source: string): string {
  let kept = ''
  let at = 0
  while (at < source.length) {
    const opensComment = source.startsWith('//', at) || source.startsWith('/*', at)
    const next = QUOTES.has(source[at]!) ? skipQuoted(source, at) : opensComment ? skipComment(source, at) : at + 1
    const piece = source.slice(at, next)
    kept += opensComment ? piece.replace(/[^\n]/g, ' ') : piece
    at = next
  }
  return kept
}

function callEnd(source: string, open: number): number {
  let depth = 0
  let at = open
  while (at < source.length) {
    const char = source[at]!
    if (QUOTES.has(char)) {
      at = skipQuoted(source, at)
      continue
    }
    if (OPENING.has(char))
      depth += 1
    else if (CLOSING.has(char) && --depth === 0)
      return at
    at += 1
  }
  return source.length
}

function testCalls(text: string): TestCall[] {
  const source = withoutComments(text)
  return [...source.matchAll(TEST_CALL)].map((match) => {
    const start = match.index + match[0].indexOf('(')
    return { title: match[4]!.replace(ESCAPED, '$1'), suite: match[1] === 'describe', start, end: callEnd(source, start) }
  })
}

export function fullTestNames(source: string): string[] {
  const calls = testCalls(source)
  return calls.filter(call => !call.suite).map((test) => {
    const chain = calls.filter(suite => suite.suite && suite.start < test.start && test.end <= suite.end)
    return [...chain.map(suite => suite.title), test.title].join(' ')
  })
}

function testFilesOf(run: string): string[] {
  return run.split(/\s+/).filter(token => TEST_FILE.test(token))
}

function namedTestsDeclare(witness: ProvenWitness, head: string, source: TestSource): boolean {
  const named = testFilesOf(witness.run).flatMap(file => fullTestNames(source(head, file) ?? '')).filter(name => name.includes(witness.test))
  return named.length > 0 && named.every(name => declaredCapabilities(name).includes(PROCESS_TABLE))
}

function declaresProcessTable(witness: ProvenWitness, head: string, source: TestSource): boolean {
  return declaredCapabilities(witness.test).includes(PROCESS_TABLE) || namedTestsDeclare(witness, head, source)
}

export function provenWitnesses(bus: WitnessBus, db: DatabaseSync, lease: BusLease, card: string | null, source: TestSource): ProvenWitness[] {
  const witnesses = cardWitnesses(card)
  if (witnesses.length === 0 || lease.head === null || !witnessGreenOnHead(bus, db, lease))
    return []
  const { head } = lease
  return witnesses.filter(witness => declaresProcessTable(witness, head, source))
}

export function busWidenedPaths(bus: SliceBus & ReadOnlyOpener, busPath: string): WidenedReader {
  return (cardId) => {
    if (!existsSync(busPath))
      return []
    const db = bus.openReadOnly(busPath)
    try {
      return widenedOnTheLatestAdmission(bus, db, cardId)
    }
    finally {
      db.close()
    }
  }
}

export type CatalogReader = () => BusCatalog

export function catalogOfTheBus(bus: ReadOnlyOpener): CatalogReader {
  return () => busCheckCatalog({ openReadOnly: file => bus.openReadOnly(file) })
}

export function gitChangedFiles(repo: string, run: GitRun = git): DepthSources['changed'] {
  return (from, to) => run(repo, ['diff', '--no-renames', '--name-only', '-z', from, to]).split('\0').filter(file => file !== '')
}

function cardScope(bodyOf: CardBodyReader, widenedOf: WidenedReader, cardId: number, catalog: CatalogReader): CardScope | null {
  const text = bodyOf(cardId)
  if (text === null)
    return null
  const parsed = parseParkingFile(`${cardId}.md`, text)
  if (parsed.kind !== 'parked')
    return null
  const { body } = parsed.parked.task
  const touches = [...new Set([...parsed.parked.task.touches, ...widenedOf(cardId)])]
  return { touches, creates: createdPaths(parsed.parked.creates), ...cardReadingOf(touches, runsOf(body), layerMasksOf(body), catalog()) }
}

export function gitDepthSources(repo: string, journal: string, bodyOf: CardBodyReader, catalog: CatalogReader, run: GitRun = git, widenedOf: WidenedReader = NOTHING_WIDENED): DepthSources {
  return {
    base: head => run(repo, ['merge-base', MAIN, head]).trim(),
    changed: gitChangedFiles(repo, run),
    predict: (task, base, head) => {
      const { line, files } = predict({ task, base, head, journal, repo })
      return { prediction: line, files: files.map(file => file.path), added: files.filter(file => file.status === 'A').map(file => file.path) }
    },
    scope: cardId => cardScope(bodyOf, widenedOf, cardId, catalog),
  }
}

export function geometryGreenOn(bus: WitnessBus, db: DatabaseSync, lease: ReviewedTask, card: string | null): boolean {
  return card !== null && geometryWitnessOf(witnessesOf(card)) !== null && witnessGreenOnHead(bus, db, lease)
}

function busGeometryGreen(bus: VisualBus, busPath: string, bodyOf: CardBodyReader): VisualSources['geometryGreen'] {
  return (lease) => {
    if (!existsSync(busPath))
      return false
    const db = bus.openReadOnly(busPath)
    try {
      return geometryGreenOn(bus, db, lease, bodyOf(lease.cardId))
    }
    finally {
      db.close()
    }
  }
}

export function busVisualSources(bus: VisualBus, repo: string, bodyOf: CardBodyReader, busPath: string, run: GitRun = git): VisualSources {
  return gitVisualSources(repo, busGeometryGreen(bus, busPath, bodyOf), cardId => bus.cardTree(process.env, busPath, String(cardId)), run)
}

export function gitReviewPlanner(repo: string, journal: string, bodyOf: CardBodyReader, catalog: CatalogReader, widenedOf: WidenedReader, run: GitRun = git, backoff: Backoff = GIT_BACKOFF, visual?: VisualSources): ReviewPlanner {
  const sources = { ...gitDepthSources(repo, journal, bodyOf, catalog, run, widenedOf), ...(visual === undefined ? {} : { visual }) }
  return (lease, earlier) => {
    if (lease.pr !== null)
      fetchPr(run, repo, lease.pr, backoff)
    return planReview(lease, earlier, sources)
  }
}

const LEFT_THE_QUEUE = [CARD_STARTED, CARD_CONTINUED, CARD_ANSWERED, PR_OPENED, CARD_STOPPED, CARD_FELL, CARD_DROPPED, CARD_CLOSED, MERGE_DONE] as const

function hasLeftTheQueue(read: ReviewSlices, card: number): boolean {
  const ofTheCard = read.where({ card })
  return LEFT_THE_QUEUE.some(type => ofTheCard.slice(type, [], 'last').length > 0)
}

export function busUnstartedTails(bus: SliceBus, db: DatabaseSync): UnstartedTails {
  return (parent) => {
    const read = bus.slicesOf(db)
    const admissions = read.where({ card: ANY_CARD, actor: TAIL_ACTOR }).slice(CARD_ADMITTED, ['source', 'depends', 'bodySha'])
    const tails = new Map<number, UnstartedTail>()
    for (const { card, fields } of admissions) {
      const depends = Array.isArray(fields.depends) ? fields.depends : []
      if (card === null || fields.source !== TAIL_SOURCE || depends[0] !== parent)
        continue
      tails.set(card, { card, bodySha: typeof fields.bodySha === 'string' ? fields.bodySha : null })
    }
    return [...tails.values()].filter(tail => !hasLeftTheQueue(read, tail.card)).sort((a, b) => a.card - b.card)
  }
}
