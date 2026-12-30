export const DEFAULT_CLIENT_MODEL = 'auto'

export const CLIENT_DESCRIPTIONS_DIR = 'construct.clients'

export function projectKey(cwd: string): string {
  return cwd.replace(/[/.]/g, '-')
}

export function claudeProjectsDirUnder(home: string): string {
  return [home.replace(/\/+$/, ''), '.claude', 'projects'].join('/')
}

export interface SandboxRule {
  excludedCommands: readonly string[]
  allowMachLookup: readonly string[]
  windowCommands: readonly string[]
}

export const CODEX_READ_ONLY_WRAPPER = 'scripts/construct/codex-read-only.mjs'

export const CODEX_READ_ONLY_COMMAND = `node ${CODEX_READ_ONLY_WRAPPER}`

export const CAPABILITY_SANDBOX_RULES: Readonly<Record<string, SandboxRule>> = {
  'codex-exec': { excludedCommands: ['codex exec *'], allowMachLookup: [], windowCommands: [`${CODEX_READ_ONLY_COMMAND} *`] },
  'gh-read': { excludedCommands: [], allowMachLookup: ['com.apple.trustd*'], windowCommands: [] },
}

const CAPABILITY_RULES = Object.values(CAPABILITY_SANDBOX_RULES)

export const WINDOW_COMMANDS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.windowCommands)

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
