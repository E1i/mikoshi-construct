import type { DatabaseSync } from 'node:sqlite'
import type { Review } from './reviewer.js'
import { createHash } from 'node:crypto'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { appendCardEvent, cardBodyText, laid } from '../../core/card-bodies.js'
import { inTransaction } from '../../core/db.js'
import { CARD_ADMITTED, CARD_DROPPED } from '../../core/events.js'
import { latestGitHubNumber } from './pr-close.js'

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

export function mutationOnlyFindings(review: Review): string[] | null {
  if (review.findings.length === 0)
    return null
  const mutations = new Set((review.survivingMutations ?? []).map(finding => finding.trim()))
  const bodyNotes = new Set((review.prBodyNotes ?? []).map(finding => finding.trim()))
  const isMutation = (finding: string): boolean => mutations.has(finding.trim())
  if (!review.findings.every(finding => isMutation(finding) || bodyNotes.has(finding.trim())))
    return null
  return review.findings.filter(isMutation)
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
    `${tailOrigin(tail)} recorded pass with surviving mutations (D-638). Kill each surviving mutation with a test; the mutations, word for word:`,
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

export function dropUnstartedTails(db: DatabaseSync, unstarted: UnstartedTails, ts: string, pass: TailPass, kept: number | null): number[] {
  return unstarted(pass.parent).filter(({ card }) => card !== kept).flatMap(({ card, bodySha }) => {
    const payload = { from: null, to: SUPERSEDED_TARGET, bodySha, reason: supersededReason(pass, kept) }
    return appendCardEvent(BUS_CONTRACT, db, TAIL_ACTOR, { type: CARD_DROPPED, cardId: card, ts, dedupeKey: `${CARD_DROPPED}:${card}:${SUPERSEDED_TARGET}:${pass.taskKey}`, payload }) ? [card] : []
  })
}

export interface BusTailParts {
  db: DatabaseSync
  gitHub: Parameters<typeof latestGitHubNumber>[0]
  clock: () => Date
  cardStates: () => HeldCards
  unstartedTails: UnstartedTails
}

export class BusTailIntake implements TailIntake {
  constructor(private readonly parts: BusTailParts) {}

  file(tail: Tail): number | null {
    if (tail.findings.length === 0)
      return null
    const { db } = this.parts
    const body = cardBodyText(db, tail.parent)
    const parent = body === null ? null : tailParentOf(body)
    if (parent === null)
      throw new Error(`card #${tail.parent} has no admitted body in the bus, so no tail card is filed`)
    const onGitHub = latestGitHubNumber(this.parts.gitHub)
    return inTransaction(db, () => {
      const id = nextTailNumber(this.parts.cardStates(), [tail.pr ?? 0, onGitHub])
      const text = tailCardText(id, parent, tail)
      const line = text.split('\n')[0]!.slice(CARD_HEADER.length)
      const ts = this.parts.clock().toISOString()
      if (!appendCardEvent(BUS_CONTRACT, db, TAIL_ACTOR, laid(db, { type: CARD_ADMITTED, cardId: id, ts, dedupeKey: tailKey(tail.taskKey), payload: { card: line, lane: null, depends: [tail.parent], decision: 'auto', contour: 'cheap', confirmation: 'auto', corrections: [], bodySha: tailBodySha(text), text, textSha: tailTextSha(text), source: TAIL_SOURCE } })))
        return null
      dropUnstartedTails(db, this.parts.unstartedTails, ts, tail, id)
      return id
    })
  }

  supersede(pass: TailPass): number[] {
    const { db } = this.parts
    return inTransaction(db, () => dropUnstartedTails(db, this.parts.unstartedTails, this.parts.clock().toISOString(), pass, null))
  }
}
