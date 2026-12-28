import { constructCommand } from '../../scripts/core/command-registry/owner-commands.js'

export const LIMIT_WRITER_COMMAND = 'construct-intake limit'

export const MACHINE_LIMIT_FLAGS = { sessions: 'sessions', workers: 'workers', loadPerCore: 'load-per-core', reviewModel: 'review-model' } as const

export const SLOT_WAIT = 'session-slot'

export type MachineLimitKey = keyof typeof MACHINE_LIMIT_FLAGS

export interface ConfigTreeWords {
  title: string
  noFile: string
  changes: (count: number) => string
  edit: string
  keys: { sessions: string, workers: string, loadPerCore: string, reviewModel: string }
  live: (count: number) => string
  busy: (count: number) => string
  loadNow: (load: string, cores: number) => string
  fromCores: (cores: number, perSession: number) => string
  fromConstant: (name: string) => string
  noCap: string
  clientModel: string
  envOverride: (variable: string) => string
  change: (who: string, at: string) => string
  shift: (key: string, was: string | null, became: string) => string
}

const CONFIG_TREE_WORDS: ConfigTreeWords = {
  title: 'CONFIG',
  noFile: 'NO limit.json · DEFAULTS',
  changes: count => `OLDER CHANGES · ${count}`,
  edit: 'edit › terminal',
  keys: { sessions: 'sessions', workers: 'workers', loadPerCore: 'load / core', reviewModel: 'review model' },
  live: count => `${count} live now`,
  busy: count => `${count} busy now`,
  loadNow: (load, cores) => `load ${load} on ${cores} cores now`,
  fromCores: (cores, perSession) => `default · ${cores} cores / ${perSession}`,
  fromConstant: name => `default · ${name}`,
  noCap: 'default · no cap',
  clientModel: 'default · the client picks',
  envOverride: variable => `${variable} overrides limit.json`,
  change: (who, at) => `${who} · ${at}`,
  shift: (key, was, became) => `${key} ${was ?? 'default'} → ${became}`,
}

export interface LimitLore {
  limitQuietInvalid: (given: string | undefined) => string
  limitQuietWritten: (quiet: boolean, file: string) => string
  limitInvalid: (flag: string, given: string) => string
  limitWritten: (changes: readonly string[], file: string) => string
  limitChange: (key: string, was: string | null, became: string) => string
  limitNeedsBus: (command: string) => string
  boardConfigTree: ConfigTreeWords
}

export const LIMIT_LORE: LimitLore = {
  limitQuietInvalid: (given: string | undefined) => `BAD SIGNAL // --quiet takes on or off${given === undefined ? '' : `, not ${given}`}: ${constructCommand('limit')} --quiet on|off; nothing was written`,
  limitQuietWritten: (quiet: boolean, file: string) => `MACHINE LIMIT REWRITTEN // quiet ${quiet ? 'on' : 'off'} in ${file}`,
  limitInvalid: (flag: string, given: string) => `BAD SIGNAL // --${flag} does not take ${given === '' ? 'an empty value' : given}: ${LIMIT_WRITER_COMMAND} --${flag} <value>; nothing was written`,
  limitWritten: (changes: readonly string[], file: string) => `MACHINE LIMIT REWRITTEN // ${changes.join(' · ')} in ${file}; the bus logged the change`,
  limitChange: (key: string, was: string | null, became: string) => `${key} ${was ?? 'default'} → ${became}`,
  limitNeedsBus: (command: string) => `NO BUS ON THE LINE // a limit change is logged on the bus, and this build has none wired: ${command}; nothing was written`,
  boardConfigTree: CONFIG_TREE_WORDS,
}

export const PLAIN_LIMIT_LORE: LimitLore = {
  limitQuietInvalid: (given: string | undefined) => `--quiet takes on or off${given === undefined ? '' : `, not ${given}`}: run ${constructCommand('limit')} --quiet on|off; nothing was written.`,
  limitQuietWritten: (quiet: boolean, file: string) => `Quiet is ${quiet ? 'on' : 'off'} in ${file}; the other machine limits there are unchanged.`,
  limitInvalid: (flag: string, given: string) => `--${flag} does not take ${given === '' ? 'an empty value' : given}: run ${LIMIT_WRITER_COMMAND} --${flag} <value>; nothing was written.`,
  limitWritten: (changes: readonly string[], file: string) => `Wrote ${changes.join(', ')} to ${file}; each change is an event on the bus.`,
  limitChange: (key: string, was: string | null, became: string) => `${key} ${was ?? 'default'} → ${became}`,
  limitNeedsBus: (command: string) => `A limit change is recorded on the bus and this command has no bus wired; run ${command} instead. Nothing was written.`,
  boardConfigTree: CONFIG_TREE_WORDS,
}
