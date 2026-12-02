import { LANE_FILE } from '../../src/card/grammar.js'

export { LANE_FILE }
export const UNKNOWN = 'unknown'

const FIELDS = ['purpose', 'touches', 'createdBy', 'createdAt', 'status'] as const

const TEXT_FIELDS = ['purpose', 'createdBy', 'createdAt', 'status'] as const

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

export function laneJsonProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return ['lane.json is not an object']
  const record = value as Record<string, unknown>
  const extra = Object.keys(record).filter(key => !(FIELDS as readonly string[]).includes(key)).map(key => `${key} is not a lane.json field`)
  const missing = FIELDS.filter(field => !(field in record)).map(field => `${field} is missing`)
  const texts = TEXT_FIELDS.filter(field => field in record && !isText(record[field])).map(field => `${field} is not a non-empty string`)
  const touches = record.touches
  const touchesProblem = 'touches' in record && touches !== UNKNOWN && !(Array.isArray(touches) && touches.every(isText))
    ? [`touches is neither '${UNKNOWN}' nor a list of non-empty strings`]
    : []
  return [...extra, ...missing, ...texts, ...touchesProblem]
}
