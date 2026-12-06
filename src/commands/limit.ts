import type { Ui } from '../ui/console.js'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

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
