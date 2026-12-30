import type { Ui } from '../ui/console.js'
import type { MachineLimitKey } from '../ui/limit-lore.js'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { LIMIT_WRITER_COMMAND, MACHINE_LIMIT_FLAGS } from '../ui/limit-lore.js'

export const LIMIT_EXIT = { written: 0, refused: 2 } as const
export const QUIET_WORDS = ['on', 'off'] as const
export const LIMIT_FILE = 'limit.json'
export const LIMIT_DIR_VARIABLE = 'CONSTRUCT_MACHINE_DIR'

export type QuietWord = typeof QUIET_WORDS[number]

export type LimitResult
  = | { kind: 'written', file: string, quiet: boolean }
    | { kind: 'refused', given: string | undefined }

export interface LimitPlace {
  env: NodeJS.ProcessEnv
  home: string
}

function isQuietWord(value: string | undefined): value is QuietWord {
  return (QUIET_WORDS as readonly (string | undefined)[]).includes(value)
}

export function limitDirOf(place: LimitPlace): string {
  return place.env[LIMIT_DIR_VARIABLE] ?? path.join(place.home, '.construct', 'machine')
}

function storedLimits(file: string): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

function writeLimits(file: string, limits: Record<string, unknown>): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.tmp`
  writeFileSync(staged, JSON.stringify(limits))
  renameSync(staged, file)
}

export function runLimit(options: { quiet: string | undefined } & LimitPlace): LimitResult {
  if (!isQuietWord(options.quiet))
    return { kind: 'refused', given: options.quiet }
  const file = path.join(limitDirOf(options), LIMIT_FILE)
  const quiet = options.quiet === 'on'
  writeLimits(file, { ...storedLimits(file), quiet })
  return { kind: 'written', file, quiet }
}

export function printLimit(ui: Ui, result: LimitResult): number {
  if (result.kind === 'refused') {
    ui.flatline(ui.lore.limitQuietInvalid(result.given))
    return LIMIT_EXIT.refused
  }
  ui.ok(ui.lore.limitQuietWritten(result.quiet, result.file))
  return LIMIT_EXIT.written
}

export type MachineLimitGiven = Partial<Record<MachineLimitKey, string>>

export type MachineLimitResult
  = | { kind: 'written', file: string, changes: readonly { key: MachineLimitKey, was: number | string | null, became: number | string }[] }
    | { kind: 'invalid', key: MachineLimitKey, given: string }
    | { kind: 'empty' }

export type MachineLimitPort = (given: MachineLimitGiven) => MachineLimitResult

const MACHINE_LIMIT_HELP: Readonly<Record<MachineLimitKey, string>> = {
  sessions: 'live card sessions across every bus on this machine; the default is one per four cores',
  workers: 'bus workers; with none written there is no cap',
  loadPerCore: 'the load per core past which no session starts; the default is 1',
  reviewModel: 'the model review sessions run on; CONSTRUCT_REVIEW_MODEL, when set, overrides it',
}

const MACHINE_LIMIT_KEYS = Object.keys(MACHINE_LIMIT_FLAGS) as MachineLimitKey[]

export const MACHINE_LIMIT_ARGS: Readonly<Record<string, { type: 'string', description: string }>> = Object.fromEntries(MACHINE_LIMIT_KEYS.map(key => [MACHINE_LIMIT_FLAGS[key], { type: 'string', description: MACHINE_LIMIT_HELP[key] }]))

export function machineLimitGiven(args: Readonly<Record<string, unknown>>): MachineLimitGiven {
  return Object.fromEntries(MACHINE_LIMIT_KEYS.flatMap((key) => {
    const value = args[MACHINE_LIMIT_FLAGS[key]]
    return value === undefined ? [] : [[key, String(value)]]
  }))
}

export function printMachineLimit(ui: Ui, result: MachineLimitResult | null, busRequest: string): number {
  if (result === null) {
    ui.flatline(ui.lore.limitNeedsBus(busRequest))
    return LIMIT_EXIT.refused
  }
  if (result.kind === 'empty')
    return LIMIT_EXIT.written
  if (result.kind === 'invalid') {
    ui.flatline(ui.lore.limitInvalid(MACHINE_LIMIT_FLAGS[result.key], result.given))
    return LIMIT_EXIT.refused
  }
  ui.ok(ui.lore.limitWritten(result.changes.map(change => ui.lore.limitChange(MACHINE_LIMIT_FLAGS[change.key], change.was === null ? null : String(change.was), String(change.became))), result.file))
  return LIMIT_EXIT.written
}

export interface LimitCommandParts extends LimitPlace {
  machineLimit: MachineLimitPort | undefined
}

export function runLimitCommand(ui: Ui, args: Readonly<Record<string, unknown>> & { quiet?: string }, parts: LimitCommandParts): number {
  const given = machineLimitGiven(args)
  const quietGiven = args.quiet !== undefined || Object.keys(given).length === 0
  const writeQuiet = (): number => printLimit(ui, runLimit({ quiet: args.quiet, env: parts.env, home: parts.home }))
  if (!quietGiven)
    return printMachineLimit(ui, parts.machineLimit === undefined ? null : parts.machineLimit(given), LIMIT_WRITER_COMMAND)
  if (Object.keys(given).length === 0 || !isQuietWord(args.quiet))
    return writeQuiet()
  if (parts.machineLimit === undefined)
    return printMachineLimit(ui, null, LIMIT_WRITER_COMMAND)
  const limits = parts.machineLimit(given)
  if (limits.kind === 'invalid')
    return printMachineLimit(ui, limits, LIMIT_WRITER_COMMAND)
  const quietExit = writeQuiet()
  return quietExit === LIMIT_EXIT.written ? printMachineLimit(ui, limits, LIMIT_WRITER_COMMAND) : quietExit
}
