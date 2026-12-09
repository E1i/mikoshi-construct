import type { Role, SessionPolicy, SessionTool } from './contract.js'
import { shellWord } from '../tree-publish.js'

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = ['codex exec *']

export const SECOND_CLIENT_PROBE_PROMPT = 'Reply with the single word ok.'

const SECOND_CLIENT_READ_ONLY_IN = ['codex', 'exec', '--json', '-s', 'read-only', '-C'] as const

const BARE_WORD = /^[\w./=:@-]+$/

export function commandLineWord(word: string): string {
  return BARE_WORD.test(word) ? word : shellWord(word)
}

const ROLE_COMMANDS: Readonly<Partial<Record<Role, (tree: string) => readonly string[]>>> = {
  launch: tree => [[...SECOND_CLIENT_READ_ONLY_IN, tree, SECOND_CLIENT_PROBE_PROMPT].map(commandLineWord).join(' ')],
}

export function roleCommandsOf(role: Role, tree: string): readonly string[] {
  return ROLE_COMMANDS[role]?.(tree) ?? []
}

export function launchPolicy(gateCommands: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths: [], mcpOff: true, tools }
}

export function answerPolicy(gateCommands: string[], writePaths: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths, mcpOff: true, tools }
}
