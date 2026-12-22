export const VERDICT_ACTION_PREFIX = 'verdict-'

export function answerActionOf(verdict: unknown): string | undefined {
  return typeof verdict === 'number' && Number.isSafeInteger(verdict) && verdict > 0 ? `${VERDICT_ACTION_PREFIX}${verdict}` : undefined
}
