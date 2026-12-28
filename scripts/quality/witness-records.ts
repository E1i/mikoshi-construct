import { WITNESS_RECORDED } from '../core/events/events.js'

export interface WitnessRecord {
  verdict: string
  detail: string
}

export interface WitnessQuery {
  types: string[]
  card: number
  legacy: false
}

export type WitnessEvents = (query: WitnessQuery) => readonly { data: object | null }[]

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function withWitnessRecords<T extends object>(admission: T, records: readonly WitnessRecord[]): T & { witnessRecords?: readonly WitnessRecord[] } {
  return records.length === 0 ? admission : { ...admission, witnessRecords: records }
}

export function witnessRecordsOf(events: WitnessEvents, cardId: number): WitnessRecord[] {
  return events({ types: [WITNESS_RECORDED], card: cardId, legacy: false }).map(({ data }) => {
    const { verdict, detail } = (data ?? {}) as { verdict?: unknown, detail?: unknown }
    return { verdict: textOf(verdict), detail: textOf(detail) }
  })
}
