import type { CiAct } from '../../ports/ci-reading.js'
import type { GhFailureCause } from '../../ports/gh.js'
import type { ArtifactDownload } from '../weights-law.js'
import type { Mutant } from './generate.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { messageOf } from '../../core/errors.js'

export const MUTATIONS_JOB = 'mutations'
export const SURVIVORS_ARTIFACT = 'mutation-survivors'
export const SURVIVORS_FILE = 'mutation-survivors.json'
export const SURVIVORS_CONTRACT = 1

export interface SurvivingMutant {
  file: string
  line: number
  operator: string
  source: string
  replacement: string
}

export interface Survivors {
  contract: typeof SURVIVORS_CONTRACT
  head: string
  unchecked: number
  survivors: SurvivingMutant[]
}

export type ParsedSurvivors = { read: Survivors } | { refused: string }

type Checks = Readonly<Record<string, (value: unknown) => boolean>>

const LINE_BREAK = '\n'
const FULL_SHA = /^[0-9a-f]{40}$/

const isText = (value: unknown): boolean => typeof value === 'string'
const isFilledText = (value: unknown): boolean => isText(value) && value !== ''
const isCountFrom = (least: number) => (value: unknown): boolean => Number.isInteger(value) && Number(value) >= least

const REPORT_FIELDS: Checks = {
  contract: value => value === SURVIVORS_CONTRACT,
  head: value => isText(value) && FULL_SHA.test(String(value)),
  unchecked: isCountFrom(0),
  survivors: Array.isArray,
}

const SURVIVOR_FIELDS: Checks = { file: isFilledText, line: isCountFrom(1), operator: isFilledText, source: isFilledText, replacement: isText }

export function survivorOf(file: string, source: string, { operator, line, start, end, text }: Pick<Mutant, 'operator' | 'line' | 'start' | 'end' | 'text'>): SurvivingMutant {
  const from = source.slice(0, start).lastIndexOf(LINE_BREAK) + 1
  const lineEnd = source.indexOf(LINE_BREAK, end)
  const to = lineEnd === -1 ? source.length : lineEnd
  return { file, line, operator, source: source.slice(from, to), replacement: source.slice(from, start) + text + source.slice(end, to) }
}

export function survivorsText(head: string, unchecked: number, survivors: readonly SurvivingMutant[]): string {
  return `${JSON.stringify({ contract: SURVIVORS_CONTRACT, head, unchecked, survivors }, null, 2)}\n`
}

function faultIn(name: string, value: unknown, fields: Checks): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return `${name} is not an object`
  const wrong = Object.entries(fields).find(([key, holds]) => !holds((value as Record<string, unknown>)[key]))
  if (wrong !== undefined)
    return `${name}.${wrong[0]} is missing or of another shape`
  const unknown = Object.keys(value).find(key => !Object.hasOwn(fields, key))
  return unknown === undefined ? null : `${name}.${unknown} is an unknown key`
}

export function parseSurvivors(text: string): ParsedSurvivors {
  let value: unknown
  try {
    value = JSON.parse(text)
  }
  catch (error) {
    return { refused: `it is not JSON: ${messageOf(error)}` }
  }
  const fault = faultIn('survivors', value, REPORT_FIELDS)
    ?? (value as Survivors).survivors.map((survivor, at) => faultIn(`survivors[${at}]`, survivor, SURVIVOR_FIELDS)).find(found => found !== null)
  return typeof fault === 'string' ? { refused: fault } : { read: value as Survivors }
}

export type SurvivorsOfRun
  = | { kind: 'read', survivors: SurvivingMutant[] }
    | { kind: 'later', why: string }
    | { kind: 'unread', why: string }

type SurvivorsDownload = (...asked: Parameters<ArtifactDownload>) => CiAct

const NO_ARTIFACT_CAUSE: GhFailureCause = 'failed'

export function survivorsOfRun(download: SurvivorsDownload, run: number, head: string): SurvivorsOfRun {
  const dir = mkdtempSync(path.join(tmpdir(), `${SURVIVORS_ARTIFACT}-`))
  try {
    const downloaded = download(run, { name: SURVIVORS_ARTIFACT, dir })
    if (!downloaded.done)
      return { kind: (downloaded.cause ?? NO_ARTIFACT_CAUSE) === NO_ARTIFACT_CAUSE ? 'unread' : 'later', why: `the ${SURVIVORS_ARTIFACT} artifact of run ${run} was not downloaded: ${downloaded.reason}` }
    const parsed = parseSurvivors(readFileSync(path.join(dir, SURVIVORS_FILE), 'utf8'))
    if ('refused' in parsed)
      return { kind: 'unread', why: `the ${SURVIVORS_ARTIFACT} artifact of run ${run} was refused: ${parsed.refused}` }
    if (parsed.read.head !== head)
      return { kind: 'unread', why: `the ${SURVIVORS_ARTIFACT} artifact of run ${run} names the head ${parsed.read.head}, not ${head}` }
    return { kind: 'read', survivors: parsed.read.survivors }
  }
  catch (error) {
    return { kind: 'unread', why: `the ${SURVIVORS_ARTIFACT} artifact of run ${run} could not be read: ${messageOf(error)}` }
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
