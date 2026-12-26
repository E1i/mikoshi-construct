import type { BusCatalog } from '../../ci/card-runs.js'
import type { BusEventDraft, BusLease } from '../../core/bus-contract.js'
import type { ReviewReader, ReviewReadings } from '../../core/repositories/review-repository.js'
import type { CardBodyReader } from '../../intake/parking-reads.js'
import type { Backoff } from '../../ports/git.js'
import type { reviewCandidates } from '../../supervisor/derive-queues.js'
import type { CardDiffSource } from './carried-verdict.js'
import type { CardScope, DepthSources, ReviewedTask, ReviewPlanner, VisualSources } from './review-depth.js'
import type { ProvenWitness } from './reviewer.js'
import { createHash } from 'node:crypto'
import { layerMasksOf, runsOf } from '../../../src/card/grammar.js'
import { parseParkingFile } from '../../../src/card/parking.js'
import { geometryWitnessOf } from '../../../src/card/visual-only.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { busCheckCatalog, cardReadingOf } from '../../ci/card-runs.js'
import { CAPABILITIES, declaredCapabilities } from '../../ci/sandbox-failing.js'
import { SCOPE_WIDENED } from '../../core/events.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { predict } from '../../policy/morse/predict.js'
import { createdPaths } from '../../policy/touch-scope.js'
import { portGit as git, GIT_BACKOFF, syncThroughPort } from '../../ports/git.js'
import { diskPredictionJournal } from '../../ports/prediction-journal.js'
import { CONCEPT_WIDENING_REASON } from '../launch/tree-pr-widening.js'
import { gitVisualSources, planReview } from './review-depth.js'

const MAIN = 'origin/main'

export type ReviewTask = ReturnType<typeof reviewCandidates>[number]

export type Lease = BusLease<ReviewTask['queue']>

export type GitRun = (repo: string, args: string[]) => string

function fetchPr(run: GitRun, repo: string, pr: number, backoff: Backoff): void {
  syncThroughPort(run, repo, ['fetch', '--quiet', 'origin', 'main', `pull/${pr}/head`], backoff)
}

export type WidenedReader = (cardId: number) => string[]

export const NOTHING_WIDENED: WidenedReader = () => []

export function widenedByTheReview(reviews: Pick<ReviewReadings, 'latestAdmissionWithBody'>, ts: string, { cardId, pr, head, actor }: ReviewedTask, paths: readonly string[]): BusEventDraft[] {
  const admission = reviews.latestAdmissionWithBody(cardId)
  if (admission === null || paths.length === 0)
    return []
  return [{ ts, type: SCOPE_WIDENED, actor, cardId, pr, head, dedupeKey: `${SCOPE_WIDENED}:review:${pr}:${head}:${admission}`, payload: { paths: [...paths], admission, detail: CONCEPT_WIDENING_REASON }, legacy: false }]
}

const [, PROCESS_TABLE] = CAPABILITIES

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

type GreenWitnesses = Pick<ReviewReadings, 'witnessGreenOnHead'>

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

export function provenWitnesses(reviews: GreenWitnesses, lease: BusLease, card: string | null, source: TestSource): ProvenWitness[] {
  const witnesses = cardWitnesses(card)
  if (witnesses.length === 0 || lease.head === null || !reviews.witnessGreenOnHead(lease))
    return []
  const { head } = lease
  return witnesses.filter(witness => declaresProcessTable(witness, head, source))
}

export function busWidenedPaths(read: ReviewReader): WidenedReader {
  return cardId => read<string[]>([], reviews => reviews.widenedOnTheLatestAdmission(cardId))
}

export type CatalogReader = () => BusCatalog

export type CatalogBus = Parameters<typeof checkCatalogsOf>[0]

export function catalogOfTheBus(bus: CatalogBus): CatalogReader {
  const catalogs = checkCatalogsOf(bus)
  return () => busCheckCatalog(catalogs)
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
      const { line, files } = predict({ task, base, head, journal, repo, journalPort: diskPredictionJournal })
      return { prediction: line, files: files.map(file => file.path), added: files.filter(file => file.status === 'A').map(file => file.path) }
    },
    scope: cardId => cardScope(bodyOf, widenedOf, cardId, catalog),
  }
}

export function geometryGreenOn(reviews: GreenWitnesses, lease: ReviewedTask, card: string | null): boolean {
  return card !== null && geometryWitnessOf(witnessesOf(card)) !== null && reviews.witnessGreenOnHead(lease)
}

export function busVisualSources(read: ReviewReader, treeOf: (cardId: number) => string, repo: string, bodyOf: CardBodyReader, run: GitRun = git): VisualSources {
  return gitVisualSources(repo, lease => read<boolean>(false, reviews => geometryGreenOn(reviews, lease, bodyOf(lease.cardId))), treeOf, run)
}

export function gitReviewPlanner(repo: string, journal: string, bodyOf: CardBodyReader, catalog: CatalogReader, widenedOf: WidenedReader, run: GitRun = git, backoff: Backoff = GIT_BACKOFF, visual?: VisualSources): ReviewPlanner {
  const sources = { ...gitDepthSources(repo, journal, bodyOf, catalog, run, widenedOf), ...(visual === undefined ? {} : { visual }) }
  return (lease, earlier) => {
    if (lease.pr !== null)
      fetchPr(run, repo, lease.pr, backoff)
    return planReview(lease, earlier, sources)
  }
}
