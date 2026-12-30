import type { UsageLimit } from '../contract.js'
import { resetOf } from '../reset-date.js'

const SAYS_THE_LIMIT = /^You[’']ve hit your usage limit\b/

export function usageLimitIn(failure: string | null): UsageLimit {
  return failure !== null && SAYS_THE_LIMIT.test(failure) ? { kind: 'reached', resetsAt: resetOf('try-again-at', failure) } : { kind: 'not-reached' }
}
