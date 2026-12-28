import type { ContourSchema } from '../../contract/contours.js'
import type { RoleContract } from '../../policy/role-contract.js'
import type { VerdictWord } from './record-verdict.js'
import type { OutsideTouchMark } from './tail-card.js'
import { readContourSchema, violations } from '../../contract/contours.js'
import { BUS_VERDICT, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { outsideTouchMarksOf } from './tail-card.js'

export interface VerdictSchema extends ContourSchema {
  description?: string
  properties?: Record<string, VerdictSchema>
  items?: VerdictSchema
}

interface VerdictFile {
  verdict: VerdictWord
  findings: string[]
  survivingMutations?: string[]
  prBodyNotes?: string[]
  advice?: string[]
  outsideTouches?: OutsideTouchMark[]
}

export interface ReviewRecord extends VerdictFile {
  session: string
}

const MARK_LISTS = ['survivingMutations', 'prBodyNotes', 'advice'] as const

export function verdictSchemaOf({ returns }: Pick<RoleContract, 'returns'>): VerdictSchema {
  const schema = returns.find(record => record.name === BUS_VERDICT.name)?.schema ?? null
  if (schema === null)
    throw new Error(`the contract of the review names no schema for the ${BUS_VERDICT.name} it returns`)
  return readContourSchema(schema)
}

const VERDICT_SCHEMA = verdictSchemaOf(ROLE_CONTRACTS.review)

function verdictWithoutAdvice({ verdict, findings, advice }: VerdictFile): VerdictWord {
  if (verdict !== 'changes' || advice === undefined || findings.length === 0)
    return verdict
  const marked = new Set(advice.map(entry => entry.trim()))
  return findings.every(finding => marked.has(finding.trim())) ? 'pass' : verdict
}

function verdictFileOf(text: string, session: string): VerdictFile {
  const parsed: unknown = JSON.parse(text)
  const faults = violations(parsed, VERDICT_SCHEMA)
  if (faults.length > 0)
    throw new Error(`the review of session ${session} does not fit its schema: ${faults.join('; ')}`)
  return parsed as VerdictFile
}

export function reviewOf(text: string, session: string): ReviewRecord {
  const file = verdictFileOf(text, session)
  const marks: Pick<VerdictFile, typeof MARK_LISTS[number]> = Object.fromEntries(MARK_LISTS.flatMap(field => file[field] === undefined ? [] : [[field, file[field]]]))
  return { verdict: verdictWithoutAdvice(file), findings: file.findings, ...marks, ...outsideTouchMarksOf(file.outsideTouches, session), session }
}

function formOf(schema: VerdictSchema): string {
  if (schema.enum !== undefined)
    return schema.enum.map(option => JSON.stringify(option)).join(' | ')
  if (schema.items !== undefined)
    return `[${formOf(schema.items)}]`
  if (schema.properties !== undefined)
    return `{${Object.entries(schema.properties).map(([key, property]) => `${JSON.stringify(key)}: ${formOf(property)}`).join(', ')}}`
  return JSON.stringify(schema.description ?? schema.type)
}

export function verdictFileLine(verdictPath: string, schema: VerdictSchema = VERDICT_SCHEMA): string {
  const optional = Object.keys(schema.properties ?? {}).filter(field => !schema.required?.includes(field))
  return `Finish by writing ${verdictPath} as JSON: ${formOf(schema)}. Optional fields: ${optional.join(', ')}.`
}
