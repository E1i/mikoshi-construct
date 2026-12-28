import type { DatabaseSync } from 'node:sqlite'

export interface StoredEvent {
  id: number
  ts: string
  type: string
  card_id: number | null
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: string
}

export type Fold = (db: DatabaseSync, event: StoredEvent) => void

export class Rejection extends Error {}

export function reject(reason: string): never {
  throw new Rejection(reason)
}

export interface ObjectShape {
  arrays: boolean
}

export const OBJECTS_ONLY: ObjectShape = { arrays: false }
export const ARRAYS_TOO: ObjectShape = { arrays: true }

function parsedObject(text: string, shape: ObjectShape): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed !== null && typeof parsed === 'object' && (shape.arrays || !Array.isArray(parsed)))
      return parsed as Record<string, unknown>
  }
  catch {}
  return null
}

export function objectOrEmpty(text: string, shape: ObjectShape = OBJECTS_ONLY): Record<string, unknown> {
  return parsedObject(text, shape) ?? {}
}

export function payloadOf(event: StoredEvent): Record<string, unknown> {
  return parsedObject(event.payload, OBJECTS_ONLY) ?? reject('payload is not a JSON object')
}

export interface ReviveNames {
  admitted: string
  reviveSource: string
}

function aReviveOf(names: ReviveNames, alias: string, card: string): string {
  return `${alias}.legacy = 0 AND ${alias}.type = '${names.admitted}' AND ${alias}.card_id = ${card} AND json_extract(${alias}.payload, '$.source') = '${names.reviveSource}'`
}

export function afterTheLastRevive(names: ReviveNames, id: string, card: string, latestEventIdWhere: (alias: string, condition: string) => string): string {
  return `${id} > coalesce(${latestEventIdWhere('revived', aReviveOf(names, 'revived', card))}, 0)`
}

export const QUEUE_ACTOR = 'policy'
export const QUEUED = 'queued'
export const WITHDRAWN = 'withdrawn'

export const OWNER_WAIT_NEEDS = ['decision', 'merge', 'command'] as const
export const OWNER_WAITS = 'owner_waits'
export const OPEN_WAIT = 'open'
export const CLOSED_WAIT = 'closed'

export type OwnerWaitNeed = typeof OWNER_WAIT_NEEDS[number]

export function isOwnerWaitNeed(value: unknown): value is OwnerWaitNeed {
  return typeof value === 'string' && (OWNER_WAIT_NEEDS as readonly string[]).includes(value)
}

export const WAIT_ID = /^Q(\d+)$/

export const WAIT_LIFT_KINDS = ['new-head', 'amend', 'passed-on-head', 'decision', 'pr-merged', 'dependency-merged', 'card-merged', 'touches-cover', 'owner-answer'] as const

export type WaitLiftKind = typeof WAIT_LIFT_KINDS[number]

export interface WaitLift {
  on: readonly WaitLiftKind[]
  head?: string
  card?: number
  paths?: readonly string[]
}

function namesCardAndPathsAsData(card: unknown, paths: unknown): boolean {
  const aCard = card === undefined || (typeof card === 'number' && Number.isInteger(card) && card > 0)
  const somePaths = paths === undefined || (Array.isArray(paths) && paths.length > 0 && paths.every(each => typeof each === 'string'))
  return aCard && somePaths
}

export function isWaitLift(value: unknown): value is WaitLift {
  if (typeof value !== 'object' || value === null)
    return false
  const { on, head, card, paths } = value as Record<string, unknown>
  return Array.isArray(on) && on.length > 0 && on.every(kind => (WAIT_LIFT_KINDS as readonly unknown[]).includes(kind)) && (head === undefined || typeof head === 'string') && namesCardAndPathsAsData(card, paths)
}
