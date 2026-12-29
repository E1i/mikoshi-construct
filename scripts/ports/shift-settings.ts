import type { ShiftGate } from '../../src/manifest.js'
import type { FencePolicy, ProtectedPath } from './fence/policy.js'
import type { SessionFence } from './session.js'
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

const PACKAGE_STORE_RECORD = '.modules.yaml'

const PACKAGE_STORE_FILES: ReadonlySet<string> = new Set([PACKAGE_STORE_RECORD])

const STORE_DIRECTORY = /^\s*"?storeDir"?:\s*"?([^"\r\n]+)/m

const SHARED_GIT_READS = ['HEAD', 'config', 'packed-refs', 'info', 'hooks'] as const

const PACKAGE_STORE_RECORDS = ['.pnpm', ...PACKAGE_STORE_FILES]

const TOOL_SCRATCH: ReadonlySet<string> = new Set(['.vite', '.vite-temp', '.vitest-cache', '.cache'])

export interface ShiftSettings {
  sandbox: typeof CARD_SESSION_SANDBOX & { excludedCommands?: string[], filesystem?: { allowWrite?: string[], denyWrite?: string[] }, network: { allowedDomains?: string[] } }
  permissions: { allow: string[], deny?: string[] }
  env: typeof SESSION_BASH_CAP
  hooks: typeof WIDE_VITEST_HOOKS
}

export interface ClaudeOwnFields {
  bashAllowlist: { gate: readonly string[], daemons: readonly string[] }
  grantedRules: readonly string[]
  commandsOutsideTheSandbox: readonly string[]
  commandTimeCap: typeof SESSION_BASH_CAP
  writesOfTheEditToolOnly: readonly string[]
  namesDomains: boolean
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

function protectedByDaemon(tree: string, daemon: InstalledDaemon): ProtectedPath[] {
  return [
    { path: path.join(tree, DAEMON_SOURCE_DIRECTORY, path.basename(daemon.program)), kind: 'file' },
    { path: path.dirname(path.dirname(daemon.program)), kind: 'folder' },
  ]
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

function protectedPackages(tree: string): ProtectedPath[] {
  return treePackagesOf(tree).map(entry => ({ path: entry, kind: isPackageFile(entry) ? 'file' : 'folder' }))
}

function packageStoreOf(packages: string): string[] {
  try {
    const store = STORE_DIRECTORY.exec(readFileSync(path.join(packages, PACKAGE_STORE_RECORD), 'utf8'))?.[1]
    return store === undefined || !path.isAbsolute(store) ? [] : [store]
  }
  catch {
    return []
  }
}

function treeReads(tree: string): string[] {
  const gitDir = gitDirOfLinkedTree(tree)
  const common = gitDir === null ? null : commonDirOf(gitDir)
  const sharedGit = common === null ? [] : SHARED_GIT_READS.map(entry => path.join(common, entry))
  const packages = treePackagesRoots(tree).filter(existsSync)
  return unionOf(sharedGit, packages, ...packages.map(packageStoreOf))
}

interface ShiftFence {
  policy: FencePolicy
  claudeOwn: ClaudeOwnFields
}

function shiftFence(tree: string, gate: ShiftGate, writable: readonly string[], home: string, card: number | null): ShiftFence {
  const installed = installedDaemonCommands(tree, home)
  const daemonCommands = installed.map(daemon => daemon.command)
  const grant = grantOf(card)
  const listed = sessionHostsOnMain(tree)
  const hosts = unionOf(grant?.domains ?? [], listed.kind === 'read' ? listed.hosts : [])
  return {
    policy: {
      tree,
      treeWritable: true,
      writes: [...(grant?.homeWrites ?? []).map(entry => path.join(home, entry)), ...treeGitWrites(tree), ...writable],
      protectedPaths: [...protectedPackages(tree), ...installed.flatMap(daemon => protectedByDaemon(tree, daemon))],
      reads: treeReads(tree),
      hosts,
      sockets: CARD_SESSION_SANDBOX.network.allowUnixSockets,
      localConnections: true,
    },
    claudeOwn: {
      bashAllowlist: { gate: gate.prepush, daemons: daemonCommands },
      grantedRules: grant?.allow ?? [],
      commandsOutsideTheSandbox: unionOf(daemonCommands, grant?.excludedCommands ?? [], SANDBOX_EXCLUDED_COMMANDS, [LISTING_COMMAND]),
      commandTimeCap: SESSION_BASH_CAP,
      writesOfTheEditToolOnly: writable,
      namesDomains: grant !== null || hosts.length > 0,
    },
  }
}

export function shiftFencePolicy(tree: string, writable: readonly string[] = [], home: string = os.homedir(), card: number | null = cardOfTree(tree)): FencePolicy {
  return shiftFence(tree, { prepush: [], handoffWrite: null, codeMatrix: null }, writable, home, card).policy
}

export function sessionFence(start: Omit<SessionFence, 'policyOf'> = {}): SessionFence {
  return { ...start, policyOf: (tree, files) => shiftFencePolicy(tree, files) }
}

function editRule({ path: file, kind }: ProtectedPath): string {
  return kind === 'file' ? `Edit(/${file})` : `Edit(/${file}/**)`
}

function claudeSettings({ policy, claudeOwn }: ShiftFence): ShiftSettings {
  const allowWrite = policy.writes.filter(file => !claudeOwn.writesOfTheEditToolOnly.includes(file))
  const denyWrite = unionOf(policy.protectedPaths.map(entry => entry.path))
  const network = { ...CARD_SESSION_SANDBOX.network, ...(claudeOwn.namesDomains ? { allowedDomains: [...policy.hosts] } : {}) }
  return {
    sandbox: { ...CARD_SESSION_SANDBOX, network, excludedCommands: [...claudeOwn.commandsOutsideTheSandbox], filesystem: allowWrite.length === 0 ? { denyWrite } : { allowWrite, denyWrite } },
    permissions: {
      allow: [
        ...claudeOwn.bashAllowlist.gate.map(command => `Bash(${command})`),
        ...(policy.treeWritable ? [editRule({ path: policy.tree, kind: 'folder' })] : []),
        ...claudeOwn.bashAllowlist.daemons.map(allowRule),
        ...claudeOwn.writesOfTheEditToolOnly.map(file => editRule({ path: file, kind: 'file' })),
        ...claudeOwn.grantedRules,
      ],
      deny: policy.protectedPaths.map(editRule),
    },
    env: claudeOwn.commandTimeCap,
    hooks: WIDE_VITEST_HOOKS,
  }
}

function unionOf(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())]
}

export function shiftSettings(tree: string, gate: ShiftGate, writable: string[] = [], home: string = os.homedir(), card: number | null = cardOfTree(tree)): ShiftSettings {
  return claudeSettings(shiftFence(tree, gate, writable, home, card))
}

export function settingsFlag(settings: ShiftSettings): string[] {
  return ['--setting-sources', 'project,local', '--settings', JSON.stringify(settings)]
}
