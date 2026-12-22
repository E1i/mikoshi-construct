import { CARD_ADMITTED, CHAIN_OBSERVED, MERGE_DONE, PR_OBSERVED, REVIEW_RECORDED } from '../core/events.js'

export const OPERATOR_WORK_EVENTS = [REVIEW_RECORDED, MERGE_DONE, CHAIN_OBSERVED, CARD_ADMITTED] as const

export type FirstOfTypesOrNewHeadSince<Bus> = (bus: Bus, since: number, types: readonly string[], observed: string) => number | null

export function operatorWorkSince<Bus>(firstSince: FirstOfTypesOrNewHeadSince<Bus>, bus: Bus, cursor: number): number | null {
  return firstSince(bus, cursor, OPERATOR_WORK_EVENTS, PR_OBSERVED)
}
