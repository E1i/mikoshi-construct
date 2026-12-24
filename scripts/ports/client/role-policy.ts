import type { Role } from './contract.js'

export const SECOND_CLIENT_PROBE_PROMPT = 'Reply with the single word ok.'

const SECOND_CLIENT_READ_ONLY_IN = ['codex', 'exec', '--json', '-s', 'read-only', '-C'] as const

const BARE_WORD = /^[\w./=:@-]+$/

export function commandLineWord(word: string): string {
  return BARE_WORD.test(word) ? word : `'${word.replaceAll('\'', `'\\''`)}'`
}

const ROLE_COMMANDS: Readonly<Partial<Record<Role, (tree: string) => readonly string[]>>> = {
  launch: tree => [[...SECOND_CLIENT_READ_ONLY_IN, tree, SECOND_CLIENT_PROBE_PROMPT].map(commandLineWord).join(' ')],
}

export function roleCommandsOf(role: Role, tree: string): readonly string[] {
  return ROLE_COMMANDS[role]?.(tree) ?? []
}
