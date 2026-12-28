import type { BusEventDraft as BusEvent } from '../../core/ports/bus-contract.js'
import type { WidenedPath } from '../launch/tree-pr-widening.js'
import type { Lease } from './answer-source.js'
import type { AnswererTools, AnswerRequest } from './answerer-contract.js'
import type { AnswerScope } from './concept-scope.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { TOUCHES_FOLLOWED } from '../../core/events/events.js'
import { answerFollowed, followedLine, namesTheWeightsTable, weightsTableAsOnMain, weightsTableLine, worktreeCoverage, worktreeImporters } from '../launch/tree-pr-widening.js'
import { PREFIX } from './answerer-contract.js'
import { answerScope } from './concept-scope.js'
import { git } from './duties/tree.js'
import { EditWatch, outsideAtTheEditLine, probeRemovedLine, ProbeWatch, removeProbes, twinsAdmittedBySource } from './stream-edits.js'

export const KNOWN_VIOLATIONS = '.dependency-cruiser-known-violations.json'

export class AnswerOutsideTouches extends Error {
  constructor(lease: Lease, outside: readonly string[]) {
    super(`the answer for card #${lease.cardId} left changes to ${outside.join(', ')}, outside the touches and creates the card was admitted with and outside the tests, generated twins and changeset that follow them; the bus refused the answer commit and pushed nothing`)
  }
}

export function followedEvent(lease: Lease, paths: readonly string[], ts: string): BusEvent {
  return { ts, type: TOUCHES_FOLLOWED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${TOUCHES_FOLLOWED}:${lease.taskKey}:${lease.leaseGen}:${[...paths].sort().join(',')}`, payload: { paths: [...paths], reason: followedLine(paths) }, legacy: false }
}

function onlyAGrownViolationBaseline(outside: readonly string[]): boolean {
  return outside.length === 1 && outside[0] === KNOWN_VIOLATIONS
}

function grownBaselineLine(cardId: number): string {
  return `card #${cardId}: the answer grew ${KNOWN_VIOLATIONS}, its only change outside the touches; the bus dropped that change and sent the answer back to find a path without the new dependency violation (owner s591, Q269)`
}

interface TreeScope extends AnswerScope {
  followed: string[]
}

export class AnswerTreeScope {
  readonly editedOutside: string[] = []
  readonly removedProbes = new Set<string>()
  private readonly touches: readonly string[]
  private readonly probeWatch: ProbeWatch
  private readonly edits: EditWatch

  constructor(private readonly tools: AnswererTools, private readonly request: AnswerRequest, private readonly cardBody: string | null, private readonly stop: () => void) {
    this.touches = request.concept?.touches ?? [WEIGHTS_PATH]
    this.probeWatch = new ProbeWatch(tools.probeTree?.(request.card), cardBody)
    this.edits = new EditWatch(request.card.worktree, () => this.pending())
  }

  pending(): string[] {
    return this.tools.pending?.(this.request.card) ?? []
  }

  atTheEdit(line: string): void {
    const written = this.edits.written(line)
    if (written.length === 0 || this.editedOutside.length > 0 || this.request.outsideTouches === undefined)
      return
    const { outside } = this.scopeOfTheTree(written)
    if (outside.length === 0 || onlyAGrownViolationBaseline(outside))
      return
    this.editedOutside.push(...outside)
    console.log(`${PREFIX}${outsideAtTheEditLine(this.request.lease.cardId, outside)}`)
    this.stop()
  }

  droppedAGrownBaseline(): boolean {
    if (!onlyAGrownViolationBaseline(this.scopeOfTheTree().outside))
      return false
    git(this.request.card.worktree, ['checkout', 'HEAD', '--', KNOWN_VIOLATIONS])
    console.log(`${PREFIX}${grownBaselineLine(this.request.lease.cardId)}`)
    return true
  }

  weightsTableRestored(): void {
    if (!this.pending().every(file => this.judged(file)) && weightsTableAsOnMain(git, this.request.card.worktree, this.touches))
      console.log(`${PREFIX}${weightsTableLine(`card #${this.request.lease.cardId}`)}`)
  }

  followedOrRefused(): { followed: string[], widened: WidenedPath[] } {
    const { lease, card } = this.request
    const { followed, widened, outside, probes } = this.scopeOfTheTree()
    if (outside.length > 0)
      throw new AnswerOutsideTouches(lease, outside)
    removeProbes(card.worktree, probes).forEach(probe => this.removedProbes.add(probe))
    if (probes.length > 0)
      console.log(`${PREFIX}${probeRemovedLine(lease.cardId, probes)}`)
    return { followed, widened }
  }

  private judged(file: string): boolean {
    return file !== WEIGHTS_PATH || namesTheWeightsTable(this.touches)
  }

  private scopeOfTheTree(only?: readonly string[]): TreeScope {
    const { tools, request, cardBody } = this
    const { card, lease } = request
    const pending = this.pending().filter(file => this.judged(file))
    const { bySource, outside } = twinsAdmittedBySource(request.outsideTouches?.(only === undefined ? pending : pending.filter(file => only.includes(file))) ?? [], request.concept?.touches ?? [])
    if (outside.length === 0)
      return { followed: bySource, widened: [], outside: [], probes: [] }
    const touched = answerFollowed(git, card.worktree, outside, lease.cardId, cardBody, (tools.coverage ?? (tree => worktreeCoverage(git, tree.worktree)))(card), tools.catalog?.() ?? EMPTY_CATALOG, undefined, request.allowances)
    const scope = answerScope(touched.outside, request.concept ?? null, () => (tools.importers ?? (tree => worktreeImporters(git, tree.worktree)))(card), files => this.probeWatch.probes(files))
    return { ...scope, followed: [...bySource, ...touched.followed] }
  }
}
