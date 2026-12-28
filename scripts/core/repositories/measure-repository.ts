import type { DatabaseSync } from 'node:sqlite'
import type { EventType, PayloadKey } from '../events/events.js'

export interface MeasureSlice<K extends string> {
  id: number
  ts: string | null
  actor: string | null
  pr: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface MeasureSlices {
  where: (filter: { pr?: number, legacy?: boolean }) => MeasureSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[]) => MeasureSlice<K>[]
}

export interface MeasureBus {
  slicesOf: (db: DatabaseSync) => MeasureSlices
  restartCut: string
}

export interface MeasureRepository {
  slices: MeasureSlices
  restartCut: string
}

function slicesAlone(read: MeasureSlices): MeasureSlices {
  return {
    where: filter => slicesAlone(read.where(filter)),
    slice: (type, fields) => read.slice(type, fields),
  }
}

export function measureRepositoryOf(db: DatabaseSync, port: MeasureBus): MeasureRepository {
  return { slices: slicesAlone(port.slicesOf(db)), restartCut: port.restartCut }
}
