import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { MutationRepository } from '../../core/repositories/mutation-repository.js'
import type { EarlierTest, Pack, PackedMutation } from './filler-card.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { mutationIdOf, OPEN_MUTATION } from '../../core/quality/mutation-record.js'
import { packEditsIn } from '../../core/quality/pack-edits.js'
import { withinTouches } from '../../policy/touch-scope.js'
import { cardLives, cardSet, NO_LONGER_CANDIDATES, runs } from './card-lives.js'
import { FILLER_ACTOR, fillerCardText, isOpenPack, mergedAmong, MUTATION_TITLE, packedMutationOf, packsIn } from './filler-card.js'
import { heldSessionStop, OPEN_LAUNCHES, OPEN_PR_CARDS } from './launch-holds.js'

export const PACK_SIZE = 15
export const FILLER_FAILED = 'filler_failed'
export const MODULES_FIRST = ['node-merge', 'node-witness', 'node-review', 'rules', 'quality'] as const

export type FilesOfModules = Readonly<Record<string, readonly string[]>>

export interface MainOfTheRepository {
  head: () => string
  modules: (head: string) => FilesOfModules
  textAt: (head: string, file: string) => string | null
}

export interface FillerParts {
  launches: LaunchRepository
  mutations: Pick<MutationRepository, 'gone' | 'lastRun' | 'openRecords' | 'record' | 'stateSince'>
  archivedPacks: () => readonly Pack[]
  isJudged: (card: number) => boolean
  main: MainOfTheRepository
  admit: (textOf: (card: number) => string, after: number | null) => number
  clock: () => Date
}

export interface SlotFiller {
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

  fill(): number | null {
    this.forgetTheFolded()
    const { launches, main, admit } = this.parts
    const packs = packsIn(launches)
    const last = packs.at(-1)
    if (last !== undefined && isOpenPack(launches, last.card))
      return null
    const lastMerged = mergedAmong(launches, packs).at(-1)
    if (lastMerged !== undefined && !this.parts.isJudged(lastMerged.card))
      return null
    const open = this.openMutations()
    if (open.length === 0)
      return null
    const everyPack = [...this.parts.archivedPacks(), ...packs].sort((a, b) => a.event - b.event)
    const merged = mergedAmong(launches, everyPack)
    const head = main.head()
    const heldSince = new Map(merged.filter(({ editsFile }) => editsFile !== null).flatMap(({ event, mutations }) => mutations.map(id => [id, event] as const)))
    const waiting = open.filter(({ id, record }) => !this.isHeld(id, heldSince) || this.leftItsFile(id, record, head))
    const files = main.modules(head)
    const touched = touchesOfLiveCards(launches)
    const free = tailsOf(waiting, files).filter(({ module, mutations }) => ![...files[module ?? ''] ?? [], ...mutations.map(({ record }) => record.file)].some(file => withinTouches(file, touched)))
    const packedIn = new Map(everyPack.flatMap(({ event, mutations }) => mutations.map(id => [id, event] as const)))
    for (const { module, mutations } of free) {
      const pack = this.packOf(mutations.sort((a, b) => (packedIn.get(a.id) ?? 0) - (packedIn.get(b.id) ?? 0)), head)
      if (pack.length > 0)
        return admit(card => fillerCardText(card, module, pack, this.earlierTests(pack, merged, head)), last?.card ?? null)
    }
    return null
  }

  private isHeld(id: string, heldSince: ReadonlyMap<string, number>): boolean {
    return (heldSince.get(id) ?? 0) > (this.parts.mutations.stateSince(id) ?? 0)
  }

  private leftItsFile(id: string, record: MutationRecord, head: string): boolean {
    return this.packedAt(id, record, head) === null
  }

  private packedAt(id: string, record: MutationRecord, head: string): PackedMutation | null {
    const text = this.parts.main.textAt(head, record.file)
    return text === null ? null : packedMutationOf({ id, ...record }, record.line, text)
  }

  private earlierTests(pack: readonly PackedMutation[], merged: readonly Pack[], head: string): EarlierTest[] {
    const packed = new Set(pack.map(({ edit }) => edit.id))
    return merged.flatMap(({ mutations, testFile, editsFile }) => {
      const again = mutations.filter(id => packed.has(id))
      const text = again.length === 0 ? null : this.parts.main.textAt(head, testFile)
      if (text === null)
        return []
      const editOf = packEditsIn(editsFile === null ? null : this.parts.main.textAt(head, editsFile))
      return again.filter(id => text.includes(`${MUTATION_TITLE}${id}`)).map(id => ({ id, testFile, editsFile: editOf(id) === null ? null : editsFile }))
    })
  }

  private packOf(mutations: readonly OpenMutation[], head: string): PackedMutation[] {
    const pack: PackedMutation[] = []
    for (const { id, record } of mutations) {
      if (pack.length === PACK_SIZE)
        break
      const packed = this.packedAt(id, record, head)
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
}
