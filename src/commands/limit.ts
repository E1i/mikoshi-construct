import type { Ui } from '../ui/console.js'
import path from 'node:path'
import { MACHINE_LIMIT_FILE, machineDir, machineQuiet, setMachineQuiet } from '../../scripts/core/machine-sessions.js'

export const LIMIT_EXIT = { written: 0, refused: 2 } as const
export const QUIET_WORDS = ['on', 'off'] as const

export type QuietWord = typeof QUIET_WORDS[number]

export type LimitResult
  = | { kind: 'written', file: string, quiet: boolean }
    | { kind: 'refused', given: string | undefined }

function isQuietWord(value: string | undefined): value is QuietWord {
  return (QUIET_WORDS as readonly (string | undefined)[]).includes(value)
}

export function runLimit(options: { quiet: string | undefined, env: NodeJS.ProcessEnv, home: string }): LimitResult {
  if (!isQuietWord(options.quiet))
    return { kind: 'refused', given: options.quiet }
  const dir = machineDir(options.env, options.home)
  setMachineQuiet(dir, options.quiet === 'on')
  return { kind: 'written', file: path.join(dir, MACHINE_LIMIT_FILE), quiet: machineQuiet(dir) }
}

export function printLimit(ui: Ui, result: LimitResult): number {
  if (result.kind === 'refused') {
    ui.flatline(ui.lore.limitQuietInvalid(result.given))
    return LIMIT_EXIT.refused
  }
  ui.ok(ui.lore.limitQuietWritten(result.quiet, result.file))
  return LIMIT_EXIT.written
}
