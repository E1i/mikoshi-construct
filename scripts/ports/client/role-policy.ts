import type { Role, SessionPolicy, SessionTool } from './contract.js'

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = ['codex exec *']

const SECOND_CLIENT_READ_ONLY_IN = 'codex exec --json -s read-only -C'

const ROLE_COMMANDS: Readonly<Partial<Record<Role, (tree: string) => readonly string[]>>> = {
  launch: tree => [`${SECOND_CLIENT_READ_ONLY_IN} ${tree} *`],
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
