import type { CiAct } from '../../ports/ci-reading.js'
import type { GhFailureCause } from '../../ports/gh.js'
import type { ArtifactDownload } from '../weights-law.js'
import type { Mutant } from './generate.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { messageOf } from '../../core/layout/errors.js'

export const MUTATIONS_JOB = 'mutations'
export const SURVIVORS_ARTIFACT = 'mutation-survivors'
export const SURVIVORS_FILE = 'mutation-survivors.json'
export const NIGHT_ARTIFACT = 'mutations-night'
export const NIGHT_FILE = 'mutations-night.json'
export const SURVIVORS_CONTRACT = 2
export const SURVIVORS_CONTRACT_WITH_PACKS = 3
export const SURVIVORS_CONTRACT_WITH_GONE = 4
export const SURVIVORS_CONTRACT_BEFORE_UNCHECKED = 1

export interface SurvivingMutant {
  file: string
  line: number
  operator: string
  source: string
  replacement: string
}

export interface UncheckedMutant extends SurvivingMutant {
  reason: string
}

export interface MutantsLeft {
  survivors: SurvivingMutant[]
  unchecked: UncheckedMutant[]
  unnamed: number
}

export interface UncheckedInPack {
  id: string
  reason: string
}

export interface PackOutcomes {
  killed: string[]
  survived: string[]
  gone: string[]
  unchecked: UncheckedInPack[]
}

export interface SurvivorsLeft extends MutantsLeft {
  packs?: PackOutcomes
}

export interface Survivors extends SurvivorsLeft {
  head: string
}

export interface NightMutant extends SurvivingMutant {
  pr: number
}

export interface NightUnchecked extends NightMutant {
  reason: string
  nights: number
}

export interface NightReport {
  head: string
  taken: number[]
  survivors: NightMutant[]
  killed: NightMutant[]
  gone: NightMutant[]
  unchecked: NightUnchecked[]
}

export type ParsedNight = { read: NightReport } | { refused: string }
export type ParsedSurvivors = { read: Survivors } | { refused: string }

type Checks = Readonly<Record<string, (value: unknown) => boolean>>

const LINE_BREAK = '\n'
const FULL_SHA = /^[0-9a-f]{40}$/
const MUTATION_ID = /^[0-9a-f]{64}$/
const REFUSED_FOR_THE_CONTRACT = 'survivors.contract is missing or of another shape'

const isText = (value: unknown): boolean => typeof value === 'string'
const isFilledText = (value: unknown): boolean => isText(value) && value !== ''
const isCountFrom = (least: number) => (value: unknown): boolean => Number.isInteger(value) && Number(value) >= least

const REPORT_FIELDS: Checks = {
  contract: value => value === SURVIVORS_CONTRACT,
  head: value => isText(value) && FULL_SHA.test(String(value)),
  unchecked: Array.isArray,
  survivors: Array.isArray,
}
const FIELDS_BEFORE_UNCHECKED: Checks = { ...REPORT_FIELDS, contract: value => value === SURVIVORS_CONTRACT_BEFORE_UNCHECKED, unchecked: isCountFrom(0) }
const FIELDS_WITH_PACKS: Checks = { ...REPORT_FIELDS, contract: value => value === SURVIVORS_CONTRACT_WITH_PACKS, packs: value => value !== undefined }
const FIELDS_WITH_GONE: Checks = { ...FIELDS_WITH_PACKS, contract: value => value === SURVIVORS_CONTRACT_WITH_GONE }

const isMutationId = (value: unknown): boolean => isText(value) && MUTATION_ID.test(String(value))
const isListOfIds = (value: unknown): boolean => Array.isArray(value) && value.every(isMutationId)

const PACK_FIELDS_BEFORE_GONE: Checks = { killed: isListOfIds, survived: isListOfIds, unchecked: Array.isArray }
const PACK_FIELDS: Checks = { ...PACK_FIELDS_BEFORE_GONE, gone: isListOfIds }
const UNCHECKED_IN_PACK_FIELDS: Checks = { id: isMutationId, reason: isFilledText }

const SURVIVOR_FIELDS: Checks = { file: isFilledText, line: isCountFrom(1), operator: isFilledText, source: isFilledText, replacement: isText }
const UNCHECKED_FIELDS: Checks = { ...SURVIVOR_FIELDS, reason: isFilledText }

const NIGHT_FIELDS: Checks = { ...REPORT_FIELDS, taken: value => Array.isArray(value) && value.every(isCountFrom(1)), killed: Array.isArray, gone: Array.isArray }
const NIGHT_MUTANT_FIELDS: Checks = { ...SURVIVOR_FIELDS, pr: isCountFrom(1) }
const NIGHT_UNCHECKED_FIELDS: Checks = { ...NIGHT_MUTANT_FIELDS, reason: isFilledText, nights: isCountFrom(1) }

type PacksOfReport = Omit<PackOutcomes, 'gone'> & Partial<Pick<PackOutcomes, 'gone'>>

interface Report {
  contract: number
  head: string
  survivors: SurvivingMutant[]
  unchecked: UncheckedMutant[] | number
  packs?: PacksOfReport
}

export function survivorOf(file: string, source: string, { operator, line, start, end, text }: Pick<Mutant, 'operator' | 'line' | 'start' | 'end' | 'text'>): SurvivingMutant {
  const from = source.slice(0, start).lastIndexOf(LINE_BREAK) + 1
  const lineEnd = source.indexOf(LINE_BREAK, end)
  const to = lineEnd === -1 ? source.length : lineEnd
  return { file, line, operator, source: source.slice(from, to), replacement: source.slice(from, start) + text + source.slice(end, to) }
}

export function survivorsText(head: string, unchecked: readonly UncheckedMutant[], survivors: readonly SurvivingMutant[], packs: PackOutcomes | null = null): string {
  const report = packs === null ? { contract: SURVIVORS_CONTRACT, head, unchecked, survivors } : { contract: SURVIVORS_CONTRACT_WITH_GONE, head, unchecked, survivors, packs }
  return `${JSON.stringify(report, null, 2)}\n`
}

export function isRefusedForTheContract(why: string): boolean {
  return why.includes(REFUSED_FOR_THE_CONTRACT)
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

function faultAmong(name: string, mutants: readonly unknown[], fields: Checks): string | null {
  return mutants.map((mutant, at) => faultIn(`${name}[${at}]`, mutant, fields)).find(found => found !== null) ?? null
}

function fieldsOf(value: unknown): Checks {
  switch ((value as { contract?: unknown } | null)?.contract) {
    case SURVIVORS_CONTRACT_BEFORE_UNCHECKED:
      return FIELDS_BEFORE_UNCHECKED
    case SURVIVORS_CONTRACT_WITH_PACKS:
      return FIELDS_WITH_PACKS
    case SURVIVORS_CONTRACT_WITH_GONE:
      return FIELDS_WITH_GONE
    default:
      return REPORT_FIELDS
  }
}

function faultInPacks({ contract, packs }: Report): string | null {
  const fields = contract === SURVIVORS_CONTRACT_WITH_PACKS ? PACK_FIELDS_BEFORE_GONE : PACK_FIELDS
  return packs === undefined ? null : faultIn('packs', packs, fields) ?? faultAmong('packs.unchecked', packs.unchecked, UNCHECKED_IN_PACK_FIELDS)
}

function jsonIn(text: string): { value: unknown } | { refused: string } {
  try {
    return { value: JSON.parse(text) }
  }
  catch (error) {
    return { refused: `it is not JSON: ${messageOf(error)}` }
  }
}

export function nightText(report: NightReport): string {
  return `${JSON.stringify({ contract: SURVIVORS_CONTRACT, ...report }, null, 2)}\n`
}

export function parseNight(text: string): ParsedNight {
  const json = jsonIn(text)
  if ('refused' in json)
    return json
  const misshapen = faultIn('night', json.value, NIGHT_FIELDS)
  if (misshapen !== null)
    return { refused: misshapen }
  const { head, taken, survivors, killed, gone, unchecked } = json.value as NightReport
  const fault = faultAmong('survivors', survivors, NIGHT_MUTANT_FIELDS)
    ?? faultAmong('killed', killed, NIGHT_MUTANT_FIELDS)
    ?? faultAmong('gone', gone, NIGHT_MUTANT_FIELDS)
    ?? faultAmong('unchecked', unchecked, NIGHT_UNCHECKED_FIELDS)
  return fault === null ? { read: { head, taken, survivors, killed, gone, unchecked } } : { refused: fault }
}

export function parseSurvivors(text: string): ParsedSurvivors {
  const json = jsonIn(text)
  if ('refused' in json)
    return json
  const { value } = json
  const misshapen = faultIn('survivors', value, fieldsOf(value))
  if (misshapen !== null)
    return { refused: misshapen }
  const report = value as Report
  const { head, survivors, unchecked, packs } = report
  const [named, unnamed] = typeof unchecked === 'number' ? [[], unchecked] : [unchecked, 0]
  const fault = faultAmong('survivors', survivors, SURVIVOR_FIELDS) ?? faultAmong('unchecked', named, UNCHECKED_FIELDS) ?? faultInPacks(report)
  return fault === null ? { read: { head, survivors, unchecked: named, unnamed, ...(packs === undefined ? {} : { packs: { gone: [], ...packs } }) } } : { refused: fault }
}

type Unread = { kind: 'later', why: string } | { kind: 'unread', why: string }

export type SurvivorsOfRun = { kind: 'read' } & SurvivorsLeft | Unread
export type NightOfRun = { kind: 'read' } & NightReport | Unread

type SurvivorsDownload = (...asked: Parameters<ArtifactDownload>) => CiAct

interface AskedArtifact<Report> {
  run: number
  name: string
  file: string
  parse: (text: string) => { read: Report } | { refused: string }
}

const NO_ARTIFACT_CAUSE: GhFailureCause = 'failed'

function artifactOfRun<Report>(download: SurvivorsDownload, { run, name, file, parse }: AskedArtifact<Report>): { kind: 'read', report: Report } | Unread {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`))
  try {
    const downloaded = download(run, { name, dir })
    if (!downloaded.done)
      return { kind: (downloaded.cause ?? NO_ARTIFACT_CAUSE) === NO_ARTIFACT_CAUSE ? 'unread' : 'later', why: `the ${name} artifact of run ${run} was not downloaded: ${downloaded.reason}` }
    const parsed = parse(readFileSync(path.join(dir, file), 'utf8'))
    return 'refused' in parsed ? { kind: 'unread', why: `the ${name} artifact of run ${run} was refused: ${parsed.refused}` } : { kind: 'read', report: parsed.read }
  }
  catch (error) {
    return { kind: 'unread', why: `the ${name} artifact of run ${run} could not be read: ${messageOf(error)}` }
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function survivorsOfRun(download: SurvivorsDownload, run: number, head: string): SurvivorsOfRun {
  const artifact = artifactOfRun(download, { run, name: SURVIVORS_ARTIFACT, file: SURVIVORS_FILE, parse: parseSurvivors })
  if (artifact.kind !== 'read')
    return artifact
  const { head: judged, ...left } = artifact.report
  return judged === head ? { kind: 'read', ...left } : { kind: 'unread', why: `the ${SURVIVORS_ARTIFACT} artifact of run ${run} names the head ${judged}, not ${head}` }
}

export function nightOfRun(download: SurvivorsDownload, run: number): NightOfRun {
  const artifact = artifactOfRun(download, { run, name: NIGHT_ARTIFACT, file: NIGHT_FILE, parse: parseNight })
  return artifact.kind === 'read' ? { kind: 'read', ...artifact.report } : artifact
}
