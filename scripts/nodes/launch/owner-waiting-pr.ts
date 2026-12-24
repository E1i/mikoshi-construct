import type { ShiftTask } from '../../../src/card/task-file.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { Narrowing } from './overlap.js'
import { overlapPath } from './overlap.js'

const MERGE_NEED = 'merge'
const OWNER_NEEDS: readonly string[] = ['decision', MERGE_NEED]
const NOTE_START = '; beside it, '

export interface OwnerWaitingPr {
  cardId: number
  pr: number
  waits: string[]
}

export interface ReleasedPr extends OwnerWaitingPr {
  task: ShiftTask | null
}

export interface OwnerWaitingOverlap extends OwnerWaitingPr {
  overlapping: number
  path: string
}

const mergesAPullRequest = (wait: { need: string, pr: number | null }): boolean => wait.need === MERGE_NEED && wait.pr !== null

export function ownerWaitingPrs(launches: LaunchRepository): Map<number, OwnerWaitingPr> {
  const waits = launches.cards().openOwnerWaits().filter(wait => wait.lifter === 'owner' && OWNER_NEEDS.includes(wait.need))
  const waiting = new Map<number, OwnerWaitingPr>()
  for (const { pr, state, card_id: cardId } of launches.pullRequests()) {
    if (state !== 'open' || cardId === null || waiting.has(cardId))
      continue
    const ids = waits.filter(wait => wait.pr === pr || (wait.card === cardId && !mergesAPullRequest(wait))).map(wait => wait.id)
    if (ids.length > 0)
      waiting.set(cardId, { cardId, pr, waits: ids })
  }
  return waiting
}

export function overlapsWithReleased(card: { cardId: number, task: ShiftTask | null }, released: readonly ReleasedPr[], shared: readonly string[], narrow: Narrowing): OwnerWaitingOverlap[] {
  return released.filter(each => each.cardId !== card.cardId).flatMap(({ task, ...waiting }) => {
    const path = overlapPath(card.task, task, shared, narrow)
    return path === null ? [] : [{ ...waiting, overlapping: card.cardId, path }]
  })
}

export function ownerWaitingLine(overlap: OwnerWaitingOverlap): string {
  return `#${overlap.overlapping} overlaps #${overlap.cardId} on ${overlap.path}: open PR #${overlap.pr} waits for the owner on ${overlap.waits.join(', ')} and does not hold the start`
}

export function ownerWaitingNote(overlaps: readonly OwnerWaitingOverlap[]): string {
  return overlaps.length === 0 ? '' : `${NOTE_START}${overlaps.map(ownerWaitingLine).join('; ')}`
}

export function noteIn(reason: unknown): string {
  const start = typeof reason === 'string' ? reason.indexOf(NOTE_START) : -1
  return start === -1 ? '' : String(reason).slice(start)
}
