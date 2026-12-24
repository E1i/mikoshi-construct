import { createHash } from 'node:crypto'

export const MUTATION_CONTRACT = 1
export const MUTATION_STATES = ['open', 'killed', 'gone'] as const
export const OPEN_MUTATION = 'open'
export const KILLED_MUTATION = 'killed'
export const GONE_MUTATION = 'gone'

export type MutationState = typeof MUTATION_STATES[number]

export interface MutationIdentity {
  file: string
  operator: string
  source: string
  replacement: string
}

export interface MutationRecord extends MutationIdentity {
  contract: typeof MUTATION_CONTRACT
  line: number
  card: number
  pr: number
  release: string | null
  module: string | null
  state: MutationState
}

export type ParsedMutation = { record: MutationRecord } | { refused: string[] }

interface Check {
  holds: (value: unknown) => boolean
  expected: string
}

const isText: Check = { holds: value => typeof value === 'string', expected: 'text' }
const isFilledText: Check = { holds: value => typeof value === 'string' && value !== '', expected: 'text that is not empty' }
const isFilledTextOrNull: Check = { holds: value => value === null || isFilledText.holds(value), expected: 'text that is not empty, or null' }
const isPositiveNumber: Check = { holds: value => Number.isInteger(value) && Number(value) > 0, expected: 'a positive whole number' }

const FIELDS: Readonly<Record<keyof MutationRecord, Check>> = {
  contract: { holds: value => value === MUTATION_CONTRACT, expected: `contract version ${MUTATION_CONTRACT}` },
  file: isFilledText,
  line: isPositiveNumber,
  operator: isFilledText,
  source: isFilledText,
  replacement: isText,
  card: isPositiveNumber,
  pr: isPositiveNumber,
  release: isFilledTextOrNull,
  module: isFilledTextOrNull,
  state: { holds: value => (MUTATION_STATES as readonly unknown[]).includes(value), expected: `one of ${MUTATION_STATES.join(', ')}` },
}

function fieldFaults(value: object): string[] {
  return Object.entries(FIELDS).flatMap(([key, { holds, expected }]) => {
    if (!Object.hasOwn(value, key))
      return [`mutation.${key}: missing`]
    return holds((value as Record<string, unknown>)[key]) ? [] : [`mutation.${key}: expected ${expected}`]
  })
}

function unknownKeys(value: object): string[] {
  return Object.keys(value).filter(key => !Object.hasOwn(FIELDS, key)).map(key => `mutation.${key}: unknown key`)
}

export function parseMutation(value: unknown): ParsedMutation {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return { refused: ['mutation: expected an object'] }
  const refused = [...fieldFaults(value), ...unknownKeys(value)]
  return refused.length > 0 ? { refused } : { record: value as MutationRecord }
}

export function mutationIdOf({ file, operator, source, replacement }: MutationIdentity): string {
  return createHash('sha256').update(JSON.stringify([file, operator, source, replacement])).digest('hex')
}
