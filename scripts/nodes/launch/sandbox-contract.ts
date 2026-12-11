import type { CardClosure } from '../../intake/card-closure.js'
import path from 'node:path'
import { createdPaths, PREFIX_SUFFIX } from '../../policy/touch-scope.js'
import { EDDIES_CONFIG_FILE } from '../../ports/client/claude/adapter.js'

export const SANDBOX_UNMET = 'sandbox_unmet'

export const CLIENT_DIR = path.posix.dirname(EDDIES_CONFIG_FILE.split(path.sep).join('/'))

export const OWNER_PATCHED = `${CLIENT_DIR}/hooks`

const CLIENT_GUARDED = ['settings.json', 'settings.local.json', 'skills', '.cc-writes']

const PACKAGE_STORE = 'node_modules'

export const CLIENT_DENIED_WRITES: readonly string[] = [...CLIENT_GUARDED.map(name => `${CLIENT_DIR}/${name}`), PACKAGE_STORE]

export const INSTALL_MANIFESTS: ReadonlySet<string> = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])

export const INSTALL_COMMAND = 'pnpm install --prefer-offline'

const COMMAND_CARRIERS = /\.(?:[cm]?[jt]sx?|sh|bash|zsh|py|rb|eta)$/

const COMMAND_CARRYING_FILES: ReadonlySet<string> = new Set([...INSTALL_MANIFESTS, '.npmrc', 'Makefile', 'Dockerfile'])

const COMMAND_CARRYING_ROOTS: readonly string[] = ['.github', '.husky', CLIENT_DIR, '.cursor', '.codex']

export interface CardContract {
  touches: readonly string[]
  creates: readonly string[]
  closure: CardClosure | null
}

export interface SessionSandbox {
  writes: string[]
  ownerPatch: string[]
  commands: string[]
  install: boolean
}

export type SandboxVerdict
  = | { kind: 'met', sandbox: SessionSandbox }
    | { kind: 'refused', reason: string, paths: string[] }

function scopePathOf(entry: string): string {
  return entry.endsWith(PREFIX_SUFFIX) ? entry.slice(0, -PREFIX_SUFFIX.length) : entry
}

export function entryUnder(entry: string, root: string): boolean {
  const scope = scopePathOf(entry)
  return scope === root || scope.startsWith(`${root}/`)
}

function contractPaths(contract: CardContract): string[] {
  return [...new Set([...contract.touches, ...createdPaths([...contract.creates]), ...contract.closure?.closure ?? []])]
}

function ownerPatchedOf(contract: CardContract, paths: readonly string[]): string[] {
  const planned = (contract.closure?.ownerPlan ?? []).filter(entry => entry.plan === 'owner-patch').map(entry => entry.path)
  return [...new Set([...paths.filter(entry => entryUnder(entry, OWNER_PATCHED)), ...planned])].sort()
}

export function needsInstall(entry: string): boolean {
  return !entry.endsWith(PREFIX_SUFFIX) && INSTALL_MANIFESTS.has(path.posix.basename(entry))
}

export function unmetLine(cardId: number, paths: readonly string[]): string {
  return `card #${cardId} is not launched: its contract writes ${paths.join(', ')}, and the client denies every card session a write there whatever its sandbox grants; nothing started. Amend the card without ${paths.length === 1 ? 'that path' : 'those paths'}, or the owner makes the change`
}

export function sessionSandbox(cardId: number, contract: CardContract): SandboxVerdict {
  const paths = contractPaths(contract)
  const ownerPatch = ownerPatchedOf(contract, paths)
  const writes = paths.filter(entry => !ownerPatch.includes(entry))
  const unmet = writes.filter(entry => CLIENT_DENIED_WRITES.some(denied => entryUnder(entry, denied)))
  if (unmet.length > 0)
    return { kind: 'refused', reason: unmetLine(cardId, unmet), paths: unmet }
  const install = writes.some(needsInstall)
  return { kind: 'met', sandbox: { writes, ownerPatch, commands: install ? [INSTALL_COMMAND] : [], install } }
}

export function ownerPatchLine(paths: readonly string[]): string | null {
  if (paths.length === 0)
    return null
  return `The owner patch flow carries ${paths.join(', ')}: no card session may write there. Do not edit these paths; name in the report the change each needs, and the owner applies it.`
}

export function carriesACommand(file: string): boolean {
  return COMMAND_CARRIERS.test(file) || COMMAND_CARRYING_FILES.has(path.posix.basename(file)) || COMMAND_CARRYING_ROOTS.some(root => entryUnder(file, root))
}
