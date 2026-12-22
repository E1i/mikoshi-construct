export const OPERATOR_CONTEXT_THRESHOLD = 180_000

export type BoundaryMove = 'end' | 'next'

export function boundaryMove(context: number | null): BoundaryMove {
  return context === null || context >= OPERATOR_CONTEXT_THRESHOLD ? 'end' : 'next'
}
