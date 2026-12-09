import type { Role, SessionPolicy, SessionTool } from './contract.js'

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = ['codex exec *']

const ROLE_COMMANDS: Readonly<Partial<Record<Role, readonly string[]>>> = { launch: SANDBOX_EXCLUDED_COMMANDS }

export function roleCommandsOf(role: Role): readonly string[] {
  return ROLE_COMMANDS[role] ?? []
}

export function launchPolicy(gateCommands: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths: [], mcpOff: true, tools }
}

export function answerPolicy(gateCommands: string[], writePaths: string[], tools?: readonly SessionTool[]): SessionPolicy {
  return { profile: 'sandboxed', gateCommands, writePaths, mcpOff: true, tools }
}
