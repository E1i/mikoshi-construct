import { createHash } from 'node:crypto'
import { CARD_ADMITTED } from '../../core/events.js'
import { OWNER_ANSWER_COMMAND } from '../../core/owner-commands.js'

export const TAIL_SOURCE = 'review-tail'
export const TAIL_ACTOR = `worker:intake:${TAIL_SOURCE}`
export const TAIL_PRIORITY = 'p1'
const TAIL_SUFFIX = '-tail'
const TAIL_SIZE = 'S'
const CARD_HEADER = 'card: '
const TOUCHES_HEADER = 'touches: '
const BODY_SHA_LENGTH = 12
const TEST_PATH = /(?:^|\/)(?:tests?|e2e)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/
const CARD_LINE = /^#\d+\s+(\S+)\s+\[[^/\]]+\/([^/\]]+)\//
const HEADER_LINE = /^([a-z]+):(.*)$/

export interface Tail {
  parent: number
  pr: number | null
  head: string | null
  taskKey: string
  findings: readonly string[]
}

export type TailPass = Omit<Tail, 'findings'>

export interface TailIntake {
  file: (tail: Tail) => number | null
  supersede?: (pass: TailPass) => number[]
}

export interface TailParent {
  name: string
  milestone: string
  continue: string
  who: string
  touches: readonly string[]
}

export interface OutsideTouchMark {
  finding: string
  path: string
}

export interface MarkedFindings {
  findings: readonly string[]
  survivingMutations?: readonly string[]
  prBodyNotes?: readonly string[]
  outsideTouches?: readonly OutsideTouchMark[]
}

function isOutsideTouchMark(value: unknown): value is OutsideTouchMark {
  const mark = value as Partial<Record<keyof OutsideTouchMark, unknown>> | null
  return typeof mark?.finding === 'string' && typeof mark.path === 'string'
}

export function outsideTouchMarksOf(value: unknown, session: string): { outsideTouches?: OutsideTouchMark[] } {
  if (value === undefined)
    return {}
  if (!Array.isArray(value) || !value.every(isOutsideTouchMark))
    throw new Error(`the review of session ${session} has an outsideTouches that is no list of findings with their paths`)
  return { outsideTouches: value.map(({ finding, path }) => ({ finding, path })) }
}

export interface MarkBounds {
  markable: readonly string[]
  reserved: readonly string[]
}

const NOTHING_MARKABLE: MarkBounds = { markable: [], reserved: [] }

export function acceptedMarks({ findings, outsideTouches = [] }: MarkedFindings, { markable, reserved }: MarkBounds = NOTHING_MARKABLE, busFinding: string | null = null): OutsideTouchMark[] {
  const reported = new Set(findings.filter(finding => finding !== busFinding).map(finding => finding.trim()))
  const refused = new Set(outsideTouches.filter(mark => !markable.includes(mark.path)).map(mark => mark.finding.trim()))
  return outsideTouches.filter(({ finding }) => reported.has(finding.trim()) && !refused.has(finding.trim()) && !reserved.some(file => finding.includes(file)))
}

export function findingsThatCount({ findings, outsideTouches = [] }: MarkedFindings): string[] {
  const notes = new Set(outsideTouches.map(mark => mark.finding.trim()))
  return findings.filter(finding => !notes.has(finding.trim()))
}

type AdvisedFindings = MarkedFindings & { advice?: readonly string[] }

export function findingsThatKeepChanges(review: AdvisedFindings): string[] {
  const harmless = new Set([...(review.survivingMutations ?? []), ...(review.prBodyNotes ?? []), ...(review.advice ?? [])].map(finding => finding.trim()))
  return findingsThatCount(review).filter(finding => !harmless.has(finding.trim()))
}

type JudgedFindings = AdvisedFindings & { verdict: 'pass' | 'changes' }

export function notesNeverMakeChanges<R extends JudgedFindings>(review: R): R {
  const counted = findingsThatCount(review)
  const advice = new Set((review.advice ?? []).map(finding => finding.trim()))
  const onlyNotesLeft = counted.length < review.findings.length && counted.every(finding => advice.has(finding.trim()))
  return onlyNotesLeft ? { ...review, verdict: 'pass' } : review
}

export function mutationOnlyFindings(review: MarkedFindings): string[] | null {
  if (review.findings.length === 0)
    return null
  const mutations = new Set((review.survivingMutations ?? []).map(finding => finding.trim()))
  const bodyNotes = new Set((review.prBodyNotes ?? []).map(finding => finding.trim()))
  const isMutation = (finding: string): boolean => mutations.has(finding.trim())
  const counted = findingsThatCount(review)
  if (!counted.every(finding => isMutation(finding) || bodyNotes.has(finding.trim())))
    return null
  return counted.filter(isMutation)
}

function headerOf(text: string): Map<string, string> {
  const lines = text.split('\n')
  const end = lines.findIndex(line => line.trim() === '')
  return new Map((end === -1 ? lines : lines.slice(0, end)).flatMap((line) => {
    const match = HEADER_LINE.exec(line.trim())
    return match === null ? [] : [[match[1]!, match[2]!.trim()] as [string, string]]
  }))
}

export function tailParentOf(text: string): TailParent | null {
  const header = headerOf(text)
  const line = CARD_LINE.exec(header.get('card') ?? '')
  const touches = (header.get('touches') ?? '').split(',').map(touch => touch.trim()).filter(touch => touch !== '')
  if (line === null || touches.length === 0)
    return null
  return { name: line[1]!, milestone: line[2]!, continue: header.get('continue') ?? 'stop', who: header.get('who') ?? 'shift', touches }
}

export function tailTouches(parent: Pick<TailParent, 'touches'>): string[] {
  const tests = parent.touches.filter(touch => TEST_PATH.test(touch))
  return tests.length > 0 ? tests : [...parent.touches]
}

export function tailFiles(tail: Pick<Tail, 'findings'>): boolean {
  return tail.findings.length > 0
}

export function tailCardLine(text: string): string {
  return text.split('\n')[0]!.slice(CARD_HEADER.length)
}

export function tailOrigin(tail: Tail): string {
  return `Tail of card #${tail.parent}: the review of PR #${tail.pr ?? '—'} at ${tail.head ?? '—'}`
}

export function tailCardText(id: number, parent: TailParent, tail: Tail): string {
  const name = `${parent.name}${TAIL_SUFFIX}`
  return [
    `${CARD_HEADER}#${id} ${name} [implement/${parent.milestone}/${TAIL_SIZE}/cheap/auto] · depends #${tail.parent} · blocks —`,
    `branch: feat/${name}`,
    `${TOUCHES_HEADER}${tailTouches(parent).join(', ')}`,
    `continue: ${parent.continue}`,
    `who: ${parent.who}`,
    `priority: ${TAIL_PRIORITY}`,
    '',
    `${tailOrigin(tail)} recorded pass with surviving mutations that escaped the card session's pre-push mutation run (D-638). Kill each surviving mutation with a test; the mutations, word for word:`,
    '',
    ...tail.findings.map(finding => `- ${finding}`),
    '',
  ].join('\n')
}

export function tailTextSha(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function tailBodySha(text: string): string {
  const lines = text.split('\n')
  const headerEnd = lines.findIndex(line => line.trim() === '')
  const header = headerEnd === -1 ? lines : lines.slice(0, headerEnd)
  const body = headerEnd === -1 ? '' : lines.slice(headerEnd).join('\n').trim()
  const touches = header.find(line => line.startsWith(TOUCHES_HEADER)) ?? ''
  return createHash('sha256').update(`${touches}\n${body}`).digest('hex').slice(0, BODY_SHA_LENGTH)
}

export interface HeldCards {
  keys: () => Iterable<string>
  readonly foreign?: ReadonlySet<number>
}

export function nextTailNumber(held: HeldCards, outsideTheBus: readonly number[]): number {
  const cards = [...held.keys()].flatMap(key => /^\d+$/.test(key) ? [Number(key)] : [])
  const occupied = new Set(cards)
  let next = Math.max(0, ...cards.filter(id => held.foreign?.has(id) !== true), ...outsideTheBus) + 1
  while (occupied.has(next))
    next += 1
  return next
}

export function tailKey(taskKey: string): string {
  return `${CARD_ADMITTED}:${TAIL_SOURCE}:${taskKey}`
}

export const SUPERSEDED_TARGET = 'superseded'

export interface UnstartedTail {
  card: number
  bodySha: string | null
}

export type UnstartedTails = (parent: number) => readonly UnstartedTail[]

export function supersededReason(pass: TailPass, by: number | null): string {
  const origin = `the review of PR #${pass.pr ?? '—'} at ${pass.head ?? '—'}`
  return by === null ? `superseded: ${origin} recorded pass with no surviving mutation` : `superseded by tail #${by}: ${origin}`
}

export const LIMIT_CHOICES = ['merge', 'slices', 'stop'] as const

export function limitChoiceLine(cardId: number, pr: number, line: string): string {
  return `${line} Card #${cardId} waits for the owner on PR #${pr}: ${LIMIT_CHOICES.join(' / ')} — merge the PR as it stands, cut the card into slices, or stop it. Answer with ${OWNER_ANSWER_COMMAND} #${cardId} "<${LIMIT_CHOICES.join('|')}>".`
}

export interface LimitStop {
  cardId: number
  pr: number
  line: string
}

export interface LimitWait {
  need: 'decision'
  text: string
  card: number
  pr: number
  lift: { on: Array<'decision' | 'amend' | 'pr-merged'> }
}

export function limitWaitOf(stop: LimitStop, recutOutcome: { kind: string } | null): LimitWait | null {
  if (recutOutcome !== null)
    return null
  return { need: 'decision', text: limitChoiceLine(stop.cardId, stop.pr, stop.line), card: stop.cardId, pr: stop.pr, lift: { on: ['decision', 'amend', 'pr-merged'] } }
}
