import type { PackOutcomes } from '../../ci/mutants/survivors.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { MutationRepository } from '../../core/repositories/mutation-repository.js'
import type { MergedHead, PackVerdictReader } from './mutation-survivors.js'
import { isRefusedForTheContract } from '../../ci/mutants/survivors.js'
import { BOARD_ALARM, COMMAND_EXECUTED } from '../../core/events/events.js'
import { OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { MUTATION_SURVIVORS_ACTOR, unreadAlarm, unreadRefOf } from './mutation-survivors.js'

export const PACK_JUDGED_COMMAND = 'mutation-pack-judged'
export const PACK_LEFT_OPEN = 'mutation_pack_left_open'
export const STAYS_GREEN = 'its test stays green on the mutation'
export const NOT_NAMED = 'the artifact of its pull request holds no verdict on it'

const MERGED_PULL = 'merged'
const TITLE = 'M'

export interface PackOnTheBus {
  card: number
  mutations: readonly string[]
}

interface RecordedEvent {
  type: string
  data: Record<string, unknown> | null
}

export interface PackVerdictReads {
  events: (query: { types: string[], keys: string[] }) => readonly RecordedEvent[]
  pullRequests: () => readonly { pr: number, card_id: number | null, head: string | null, state: string | null }[]
}

export interface PackVerdictParts {
  packs: () => readonly PackOnTheBus[]
  reads: Pick<PackVerdictReads, 'events'>
  append: (event: BusEventDraft) => unknown
  mutations: Pick<MutationRepository, 'gone' | 'killed' | 'lastRun' | 'record'>
  together: (work: () => void) => void
  clock: () => Date
}

type ReasonOf = (id: string) => string

function judgedKey(card: number): string {
  return `${COMMAND_EXECUTED}:${PACK_JUDGED_COMMAND}:${card}`
}

function leftOpenKey(card: number): string {
  return `${BOARD_ALARM}:${PACK_LEFT_OPEN}:${card}`
}

function unreadKeyOf(merged: MergedHead): string {
  return unreadAlarm({ ref: unreadRefOf(merged), name: '' }, '', '').dedupeKey
}

export function packIsJudged({ events, pullRequests }: PackVerdictReads, card: number): boolean {
  const heads = pullRequests().flatMap(({ pr, card_id, head, state }) => card_id === card && state === MERGED_PULL && head !== null ? [{ pr, card, head }] : [])
  return events({ types: [COMMAND_EXECUTED, BOARD_ALARM], keys: [judgedKey(card), leftOpenKey(card), ...heads.map(unreadKeyOf)] })
    .some(({ data }) => data?.reason === PACK_LEFT_OPEN || !isRefusedForTheContract(String(data?.detail)))
}

export class PackVerdicts implements PackVerdictReader {
  private readonly closedBeforeTheFold = new Map<string, number | null>()

  constructor(private readonly parts: PackVerdictParts) {}

  judged(merged: MergedHead, run: number, outcomes: PackOutcomes | undefined): void {
    const reasons = new Map([...(outcomes?.survived ?? []).map(id => [id, STAYS_GREEN] as const), ...(outcomes?.unchecked ?? []).map(({ id, reason }) => [id, reason] as const)])
    const killed = (outcomes?.killed ?? []).filter(id => this.isOpen(id))
    const gone = (outcomes?.gone ?? []).filter(id => this.isOpen(id))
    const closed = [...killed, ...gone]
    const pack = this.unreadPackOf(merged)
    if (closed.length === 0 && pack === null)
      return
    const runs = new Map(closed.map(id => [id, this.parts.mutations.lastRun(id)]))
    const closingRun = (id: string): number => Math.max(run, runs.get(id) ?? run)
    this.parts.together(() => {
      for (const id of killed)
        this.parts.mutations.killed(this.ts(), MUTATION_SURVIVORS_ACTOR, merged.head, id, closingRun(id))
      for (const id of gone)
        this.parts.mutations.gone(this.ts(), MUTATION_SURVIVORS_ACTOR, merged.head, id, closingRun(id))
      if (pack !== null) {
        this.tellLeftOpen(pack, new Set(closed), id => reasons.get(id) ?? NOT_NAMED)
        this.markJudged(merged)
      }
    })
    runs.forEach((last, id) => this.closedBeforeTheFold.set(id, last))
  }

  withoutARun(merged: MergedHead, why: string): void {
    const pack = this.unreadPackOf(merged)
    if (pack === null)
      return
    this.parts.together(() => {
      this.tellLeftOpen(pack, new Set(), () => why)
      this.markJudged(merged)
    })
  }

  unread(merged: MergedHead, why: string): void {
    const pack = this.unreadPackOf(merged)
    if (pack !== null)
      this.tellLeftOpen(pack, new Set(), () => why)
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private unreadPackOf({ card }: MergedHead): PackOnTheBus | null {
    const pack = this.parts.packs().find(each => each.card === card)
    return pack === undefined || this.parts.reads.events({ types: [COMMAND_EXECUTED], keys: [judgedKey(card)] }).length > 0 ? null : pack
  }

  private isOpen(id: string): boolean {
    const { mutations } = this.parts
    if (mutations.record(id)?.state === OPEN_MUTATION)
      return !this.closedBeforeTheFold.has(id) || this.closedBeforeTheFold.get(id) !== mutations.lastRun(id)
    this.closedBeforeTheFold.delete(id)
    return false
  }

  private tellLeftOpen(pack: PackOnTheBus, closed: ReadonlySet<string>, reasonOf: ReasonOf): void {
    const packs = this.parts.packs()
    const heldLater = new Set(packs.slice(packs.findIndex(({ card }) => card === pack.card) + 1).flatMap(({ mutations }) => mutations))
    const left = pack.mutations.filter(id => !closed.has(id) && !heldLater.has(id) && this.isOpen(id))
    if (left.length === 0)
      return
    const detail = `pack #${pack.card} is merged and left ${left.length} of its ${pack.mutations.length} mutations open; no later pack takes them by itself: ${left.map(id => `${TITLE}${id} — ${reasonOf(id)}`).join('; ')}`
    this.parts.append({ ts: this.ts(), type: BOARD_ALARM, actor: MUTATION_SURVIVORS_ACTOR, cardId: null, pr: null, head: null, dedupeKey: leftOpenKey(pack.card), payload: { reason: PACK_LEFT_OPEN, ref: `pack:${pack.card}`, detail }, legacy: false })
  }

  private markJudged({ card, head }: MergedHead): void {
    this.parts.append({ ts: this.ts(), type: COMMAND_EXECUTED, actor: MUTATION_SURVIVORS_ACTOR, cardId: card, pr: null, head, dedupeKey: judgedKey(card), payload: { command: PACK_JUDGED_COMMAND, ok: true }, legacy: false })
  }
}
