import type { Role, SessionPolicy, SessionTool } from './contract.js'

export interface SandboxRule {
  excludedCommands: readonly string[]
  allowMachLookup: readonly string[]
}

export const CAPABILITY_SANDBOX_RULES: Readonly<Record<string, SandboxRule>> = {
  'codex-exec': { excludedCommands: ['codex exec *'], allowMachLookup: [] },
  'gh-read': { excludedCommands: [], allowMachLookup: ['com.apple.trustd*'] },
}

const RULES = Object.values(CAPABILITY_SANDBOX_RULES)

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = RULES.flatMap(rule => rule.excludedCommands)

export const SANDBOX_MACH_LOOKUPS: readonly string[] = RULES.flatMap(rule => rule.allowMachLookup)

export interface CapabilitySandbox {
  excludedCommands: string[]
  network: { allowMachLookup: string[] }
}

export function capabilitySandbox(): CapabilitySandbox {
  return { excludedCommands: [...SANDBOX_EXCLUDED_COMMANDS], network: { allowMachLookup: [...SANDBOX_MACH_LOOKUPS] } }
}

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

export function launchPolicy(gateCommands: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths: [], mcpOff: true, tools }
}

export function answerPolicy(gateCommands: string[], writePaths: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths, mcpOff: true, tools }
}
