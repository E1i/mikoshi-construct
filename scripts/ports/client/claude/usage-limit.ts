import type { UsageLimit } from '../contract.js'

const USAGE_LIMIT_REACHED = 'usage_limit_reached'
const CONVERSATION_RECORDS: readonly unknown[] = ['assistant', 'user']
const MS_PER_SECOND = 1000
const NO_RESET = 'the usage-limit record names no reset'

interface TranscriptRecord {
  type?: unknown
  apiError?: unknown
  quotaLimits?: { resetsAt?: unknown } | null
}

function recordOf(line: string): TranscriptRecord | null {
  try {
    const parsed = JSON.parse(line) as unknown
    return parsed !== null && typeof parsed === 'object' ? parsed as TranscriptRecord : null
  }
  catch {
    return null
  }
}

export function usageLimitOf(transcript: string): UsageLimit | null {
  const last = transcript.split('\n').map(recordOf).filter(record => record !== null && CONVERSATION_RECORDS.includes(record.type)).at(-1)
  if (last == null)
    return null
  if (last.apiError !== USAGE_LIMIT_REACHED)
    return { kind: 'not-reached' }
  const resetsAt = last.quotaLimits?.resetsAt
  return { kind: 'reached', resetsAt: typeof resetsAt === 'number' && Number.isFinite(resetsAt) ? new Date(resetsAt * MS_PER_SECOND).toISOString() : { unmeasured: NO_RESET } }
}
