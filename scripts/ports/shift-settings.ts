import type { ShiftGate } from '../../src/manifest.js'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { SANDBOX_EXCLUDED_COMMANDS, SANDBOX_MACH_LOOKUPS } from '../../src/client-record.js'
import { allowRule, cardTreeGitWrites, daemonProgram, SETTINGS_FILE, shippedDaemonCommands } from '../../src/materialize/daemon-commands.js'
import { isJsonObject } from '../../src/materialize/strategies.js'
import { LISTING_COMMAND } from '../core/ports/process-listing.js'
import { cardOfTree, grantOf } from './card-grants.js'
import { sessionHostsOnMain } from './session-hosts.js'
import { WIDE_VITEST_HOOKS } from './wide-vitest-guard.js'

const SANDBOX_UID = process.getuid?.() ?? -1

export const TSX_PIPE_DIRECTORY = `/tmp/claude-${SANDBOX_UID}/tsx-${SANDBOX_UID}`

export const CARD_SESSION_SANDBOX = { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, network: { allowLocalBinding: true, allowUnixSockets: [TSX_PIPE_DIRECTORY], allowMachLookup: SANDBOX_MACH_LOOKUPS } } as const

const SESSION_BASH_CAP_MS = String(30 * 60 * 1000)

export const SESSION_BASH_CAP = { BASH_MAX_TIMEOUT_MS: SESSION_BASH_CAP_MS, BASH_DEFAULT_TIMEOUT_MS: SESSION_BASH_CAP_MS, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' } as const

const DAEMON_SOURCE_DIRECTORY = 'scripts/construct'

const REPOSITORY_SETTINGS_FILES = ['.claude/settings.json', SETTINGS_FILE]

const GITDIR_POINTER = /^gitdir:[ \t]*(\S.*)$/m

const TREE_PACKAGES = 'node_modules'

const PACKAGE_STORE_FILES: ReadonlySet<string> = new Set(['.modules.yaml'])

const PACKAGE_STORE_RECORDS = ['.pnpm', ...PACKAGE_STORE_FILES]

const TOOL_SCRATCH: ReadonlySet<string> = new Set(['.vite', '.vite-temp', '.vitest-cache', '.cache'])

export interface ShiftSettings {
  sandbox: typeof CARD_SESSION_SANDBOX & { excludedCommands?: string[], filesystem?: { allowWrite?: string[], denyWrite?: string[] }, network: { allowedDomains?: string[] } }
  permissions: { allow: string[], deny?: string[] }
  env: typeof SESSION_BASH_CAP
  hooks: typeof WIDE_VITEST_HOOKS
}

function excludes(file: string, entry: string): boolean {
  try {
    const settings: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return isJsonObject(settings) && isJsonObject(settings.sandbox) && Array.isArray(settings.sandbox.excludedCommands) && settings.sandbox.excludedCommands.includes(entry)
  }
  catch {
    return false
  }
}

function gitDirOfLinkedTree(tree: string): string | null {
  try {
    const pointer = GITDIR_POINTER.exec(readFileSync(path.join(tree, '.git'), 'utf8'))?.[1]
    return pointer === undefined ? null : path.resolve(tree, pointer.trim())
  }
  catch {
    return null
  }
}

function commonDirOf(gitDir: string): string | null {
  try {
    return path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
  }
  catch {
    return null
  }
}

function mainCheckoutOf(tree: string): string | null {
  const gitDir = gitDirOfLinkedTree(tree)
  const common = gitDir === null ? null : commonDirOf(gitDir)
  return common !== null && path.basename(common) === '.git' ? path.dirname(common) : null
}

function treeGitWrites(tree: string): string[] {
  const gitDir = gitDirOfLinkedTree(tree)
  const common = gitDir === null ? null : commonDirOf(gitDir)
  return gitDir === null || common === null ? [] : cardTreeGitWrites(gitDir, common)
}

function mainCheckoutExcludes(tree: string, entry: string): boolean {
  const main = mainCheckoutOf(tree)
  return main !== null && excludes(path.join(main, SETTINGS_FILE), entry)
}

interface InstalledDaemon {
  command: string
  program: string
}

function installedDaemonCommands(tree: string, home: string = os.homedir()): InstalledDaemon[] {
  return shippedDaemonCommands(home).flatMap((command) => {
    const program = daemonProgram(command)
    if (program === null || !existsSync(program))
      return []
    const excluded = REPOSITORY_SETTINGS_FILES.some(file => excludes(path.join(tree, file), command)) || mainCheckoutExcludes(tree, command)
    return excluded ? [{ command, program }] : []
  })
}

function protectedPaths(tree: string, daemon: InstalledDaemon): { copy: string, installed: string } {
  return { copy: path.join(tree, DAEMON_SOURCE_DIRECTORY, path.basename(daemon.program)), installed: path.dirname(path.dirname(daemon.program)) }
}

function realPathOf(file: string): string | null {
  try {
    return realpathSync(file)
  }
  catch {
    return null
  }
}

function treePackagesRoots(tree: string): string[] {
  const packages = path.join(tree, TREE_PACKAGES)
  const real = realPathOf(packages)
  return unionOf([packages], real === null ? [] : [real])
}

function storeEntriesOf(modules: string): string[] {
  const entries = readdirSync(modules).filter(name => !TOOL_SCRATCH.has(name))
  return unionOf(PACKAGE_STORE_RECORDS, entries).map(name => path.join(modules, name))
}

function treePackagesOf(tree: string): string[] {
  const roots = treePackagesRoots(tree)
  if (!existsSync(roots[0]!))
    return [roots[0]!]
  return unionOf(...roots.map(storeEntriesOf))
}

function isPackageFile(entry: string): boolean {
  try {
    return statSync(entry).isFile()
  }
  catch {
    return PACKAGE_STORE_FILES.has(path.basename(entry))
  }
}

function treePackagesEdits(tree: string): string[] {
  return treePackagesOf(tree).map(entry => isPackageFile(entry) ? `Edit(/${entry})` : `Edit(/${entry}/**)`)
}

function allowedDomainsOf(tree: string, granted: readonly string[] | null): string[] | null {
  const listed = sessionHostsOnMain(tree)
  const hosts = listed.kind === 'read' ? listed.hosts : []
  return granted === null && hosts.length === 0 ? null : unionOf(granted ?? [], hosts)
}

function grantedSandbox(card: number | null, home: string, tree: string): ShiftSettings['sandbox'] {
  const grant = grantOf(card)
  const allowWrite = [...(grant?.homeWrites ?? []).map(entry => path.join(home, entry)), ...treeGitWrites(tree)]
  const allowedDomains = allowedDomainsOf(tree, grant?.domains ?? null)
  const networked = allowedDomains === null ? CARD_SESSION_SANDBOX : { ...CARD_SESSION_SANDBOX, network: { ...CARD_SESSION_SANDBOX.network, allowedDomains } }
  const sandbox = { ...networked, excludedCommands: unionOf(grant?.excludedCommands ?? [], SANDBOX_EXCLUDED_COMMANDS, [LISTING_COMMAND]) }
  const denyWrite = treePackagesOf(tree)
  return { ...sandbox, filesystem: allowWrite.length === 0 ? { denyWrite } : { allowWrite, denyWrite } }
}

function unionOf(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())]
}

export function shiftSettings(tree: string, gate: ShiftGate, writable: string[] = [], home: string = os.homedir(), card: number | null = cardOfTree(tree)): ShiftSettings {
  const installed = installedDaemonCommands(tree, home)
  const allow = [
    ...gate.prepush.map(command => `Bash(${command})`),
    `Edit(/${tree}/**)`,
    ...installed.map(daemon => allowRule(daemon.command)),
    ...writable.map(file => `Edit(/${file})`),
    ...grantOf(card)?.allow ?? [],
  ]
  const sandbox = grantedSandbox(card, home, tree)
  const packagesDeny = treePackagesEdits(tree)
  if (installed.length === 0)
    return { sandbox, permissions: { allow, deny: packagesDeny }, env: SESSION_BASH_CAP, hooks: WIDE_VITEST_HOOKS }
  const guarded = installed.map(daemon => protectedPaths(tree, daemon))
  return {
    sandbox: { ...sandbox, excludedCommands: unionOf(installed.map(daemon => daemon.command), sandbox.excludedCommands ?? []), filesystem: { ...sandbox.filesystem, denyWrite: unionOf(sandbox.filesystem?.denyWrite ?? [], guarded.flatMap(paths => [paths.copy, paths.installed])) } },
    permissions: { allow, deny: [...packagesDeny, ...guarded.flatMap(paths => [`Edit(/${paths.copy})`, `Edit(/${paths.installed}/**)`])] },
    env: SESSION_BASH_CAP,
    hooks: WIDE_VITEST_HOOKS,
  }
}

export function settingsFlag(settings: ShiftSettings): string[] {
  return ['--setting-sources', 'project,local', '--settings', JSON.stringify(settings)]
}
