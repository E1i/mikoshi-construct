export const DEFAULT_CLIENT_MODEL = 'auto'

export function projectKey(cwd: string): string {
  return cwd.replace(/[/.]/g, '-')
}

export function claudeProjectsDirUnder(home: string): string {
  return [home.replace(/\/+$/, ''), '.claude', 'projects'].join('/')
}

export interface SandboxRule {
  excludedCommands: readonly string[]
  allowMachLookup: readonly string[]
}

export const CAPABILITY_SANDBOX_RULES: Readonly<Record<string, SandboxRule>> = {
  'codex-exec': { excludedCommands: ['codex exec *'], allowMachLookup: [] },
  'gh-read': { excludedCommands: [], allowMachLookup: ['com.apple.trustd*'] },
}

const CAPABILITY_RULES = Object.values(CAPABILITY_SANDBOX_RULES)

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.excludedCommands)

export const SANDBOX_MACH_LOOKUPS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.allowMachLookup)

export interface CapabilitySandbox {
  excludedCommands: string[]
  network: { allowMachLookup: string[] }
}

export function capabilitySandbox(): CapabilitySandbox {
  return { excludedCommands: [...SANDBOX_EXCLUDED_COMMANDS], network: { allowMachLookup: [...SANDBOX_MACH_LOOKUPS] } }
}

export const CLIENT_ROLES = ['launch', 'answer', 'review', 'window'] as const
export type ClientRole = (typeof CLIENT_ROLES)[number]

export interface ClientRecord {
  id?: string
  model?: string
  roles?: Partial<Record<ClientRole, string>>
}

export function clientIdFor(record: ClientRecord | undefined, role: ClientRole): string | null {
  return record?.roles?.[role] ?? record?.id ?? null
}

export function clientModelOf(record: ClientRecord | undefined): string {
  return record?.model ?? DEFAULT_CLIENT_MODEL
}
