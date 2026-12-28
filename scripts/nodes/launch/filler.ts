import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { MutationRepository } from '../../core/repositories/mutation-repository.js'
import type { Pack, PackedMutation } from './filler-card.js'
import { MUTATION_JUDGED_EVENT } from '../../../src/commands/mutate/journal.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { COMMAND_EXECUTED, GHOST_LINE } from '../../core/events/events.js'
import { mutationIdOf, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { withinTouches } from '../../policy/touch-scope.js'
import { cardLives, cardSet, NO_LONGER_CANDIDATES, runs } from './card-lives.js'
import { FILLER_ACTOR, fillerCardText, isMergedPack, isOpenPack, MUTATION_TITLE, packedMutationOf, packsIn } from './filler-card.js'
import { heldSessionStop, OPEN_LAUNCHES, OPEN_PR_CARDS } from './launch-holds.js'

export const PACK_SIZE = 15
export const PACK_SETTLED_COMMAND = 'filler-pack-settled'
export const FILLER_FAILED = 'filler_failed'
export const MODULES_FIRST = ['node-merge', 'node-witness', 'node-review', 'rules', 'quality'] as const
const NAMED_RED = 'named-red'
const MERGED_PULL = 'merged'

export type FilesOfModules = Readonly<Record<string, readonly string[]>>

export interface MainOfTheRepository {
  head: () => string
  modules: (head: string) => FilesOfModules
  textAt: (head: string, file: string) => string | null
}

export interface FillerParts {
  launches: LaunchRepository
  mutations: Pick<MutationRepository, 'gone' | 'killed' | 'lastRun' | 'openRecords' | 'record'>
  archivedPacks: () => readonly Pack[]
  main: MainOfTheRepository
  admit: (textOf: (card: number) => string, after: number | null) => number
  clock: () => Date
}

export interface SlotFiller {
  settle: () => number
  fill: () => number | null
}

interface OpenMutation {
  id: string
  record: MutationRecord
}

interface ModuleTail {
  module: string | null
  mutations: OpenMutation[]
}

function rankOf(module: string | null): number {
  if (module === null)
    return MODULES_FIRST.length + 1
  const at = (MODULES_FIRST as readonly string[]).indexOf(module)
  return at === -1 ? MODULES_FIRST.length : at
}

function byTheOwnersOrder({ module: a }: ModuleTail, { module: b }: ModuleTail): number {
  return rankOf(a) - rankOf(b) || (a ?? '').localeCompare(b ?? '')
}

function tailsOf(open: readonly OpenMutation[], files: FilesOfModules): ModuleTail[] {
  const moduleOf = new Map(Object.entries(files).flatMap(([module, owned]) => owned.map(file => [file, module] as const)))
  const tails = new Map<string | null, OpenMutation[]>()
  for (const mutation of open) {
    const module = mutation.record.module ?? moduleOf.get(mutation.record.file) ?? null
    tails.set(module, [...tails.get(module) ?? [], mutation])
  }
  return [...tails].map(([module, mutations]) => ({ module, mutations })).sort(byTheOwnersOrder)
}

function touchesOfLiveCards(launches: LaunchRepository): string[] {
  const over = cardSet(launches, NO_LONGER_CANDIDATES)
  const working = new Set([...cardSet(launches, OPEN_LAUNCHES), ...cardSet(launches, OPEN_PR_CARDS)])
  return [...cardLives(launches).values()]
    .filter(life => !over.has(life.cardId) && (runs(life) || working.has(life.cardId)))
    .flatMap(life => launches.cards().admittedBodyOf(life.cardId)?.touches.map(String) ?? life.task?.touches ?? [])
}

export function launchesAboutToStart(launches: LaunchRepository): number {
  const lives = cardLives(launches)
  return [...cardSet(launches, OPEN_LAUNCHES)].filter((cardId) => {
    const life = lives.get(cardId)
    return life !== undefined && !runs(life) && cardHoldOn(launches.holds(), cardId) === null && heldSessionStop(launches, cardId) === null
  }).length
}

export class MutationFiller implements SlotFiller {
  private readonly closedBeforeTheFold = new Map<string, number | null>()

  constructor(private readonly parts: FillerParts) {}

  settle(): number {
    this.forgetTheFolded()
    const { launches, mutations } = this.parts
    const pack = packsIn(launches).at(-1)
    if (pack === undefined || this.isSettled(pack) || !isMergedPack(launches, pack.card))
      return 0
    const head = launches.pullRequests().filter(pull => pull.card_id === pack.card && pull.state === MERGED_PULL).at(-1)?.head ?? null
    if (head === null)
      return 0
    const red = this.judgedRed(pack.card)
    const ts = this.parts.clock().toISOString()
    const killed = launches.inTransaction(() => {
      const closed = pack.mutations.filter(id => red.has(id) && mutations.record(id)?.state === OPEN_MUTATION && mutations.killed(ts, FILLER_ACTOR, head, id, mutations.lastRun(id) ?? undefined))
      launches.append({ ts, type: COMMAND_EXECUTED, actor: FILLER_ACTOR, cardId: pack.card, pr: null, head, dedupeKey: this.settledKey(pack), payload: { command: PACK_SETTLED_COMMAND, ok: true }, legacy: false })
      return closed
    })
    killed.forEach(id => this.closedBeforeTheFold.set(id, mutations.lastRun(id)))
    return killed.length
  }

  fill(): number | null {
    const { launches, main, admit } = this.parts
    const packs = packsIn(launches)
    const last = packs.at(-1)
    if (last !== undefined && (isOpenPack(launches, last.card) || (isMergedPack(launches, last.card) && !this.isSettled(last))))
      return null
    const open = this.openMutations()
    if (open.length === 0)
      return null
    const head = main.head()
    const files = main.modules(head)
    const touched = touchesOfLiveCards(launches)
    const free = tailsOf(open, files).filter(({ module, mutations }) => ![...files[module ?? ''] ?? [], ...mutations.map(({ record }) => record.file)].some(file => withinTouches(file, touched)))
    if (free.length === 0)
      return null
    const packedIn = new Map([...this.parts.archivedPacks(), ...packs].sort((a, b) => a.event - b.event).flatMap(({ event, mutations }) => mutations.map(id => [id, event] as const)))
    for (const { module, mutations } of free) {
      const pack = this.packOf(mutations.sort((a, b) => (packedIn.get(a.id) ?? 0) - (packedIn.get(b.id) ?? 0)), head)
      if (pack.length > 0)
        return admit(card => fillerCardText(card, module, pack), last?.card ?? null)
    }
    return null
  }

  private packOf(mutations: readonly OpenMutation[], head: string): PackedMutation[] {
    const pack: PackedMutation[] = []
    for (const { id, record } of mutations) {
      if (pack.length === PACK_SIZE)
        break
      const text = this.parts.main.textAt(head, record.file)
      const packed = text === null ? null : packedMutationOf(id, record, text)
      if (packed === null)
        this.close(id, head)
      else
        pack.push(packed)
    }
    return pack
  }

  private close(id: string, head: string): void {
    const run = this.parts.mutations.lastRun(id)
    this.parts.mutations.gone(this.parts.clock().toISOString(), FILLER_ACTOR, head, id, run ?? undefined)
    this.closedBeforeTheFold.set(id, run)
  }

  private forgetTheFolded(): void {
    for (const id of this.closedBeforeTheFold.keys()) {
      if (this.parts.mutations.record(id)?.state !== OPEN_MUTATION)
        this.closedBeforeTheFold.delete(id)
    }
  }

  private openMutations(): OpenMutation[] {
    const { mutations } = this.parts
    return mutations.openRecords()
      .map(record => ({ id: mutationIdOf(record), record }))
      .filter(({ id }) => !this.closedBeforeTheFold.has(id) || this.closedBeforeTheFold.get(id) !== mutations.lastRun(id))
  }

  private judgedRed(card: number): Set<string> {
    return new Set(this.parts.launches.events({ types: [GHOST_LINE], card })
      .filter(({ data }) => data?.event === MUTATION_JUDGED_EVENT && data.outcome === NAMED_RED)
      .map(({ data }) => String(data?.id).slice(MUTATION_TITLE.length)))
  }

  private settledKey(pack: Pack): string {
    return `${COMMAND_EXECUTED}:${PACK_SETTLED_COMMAND}:${pack.card}`
  }

  private isSettled(pack: Pack): boolean {
    return this.parts.launches.events({ types: [COMMAND_EXECUTED], card: pack.card, keys: [this.settledKey(pack)] }).length > 0
  }
}
