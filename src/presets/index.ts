import type { DetectReport } from '../detect/index.js'

export type PresetId = 'node-backend' | 'node-frontend' | 'node-library' | 'monorepo'
export type AiTarget = 'claude' | 'cursor' | 'both'

export const AI_TARGET_LABELS: Record<AiTarget, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  both: 'Claude Code, Cursor',
}

export const AI_TARGETS = Object.keys(AI_TARGET_LABELS) as AiTarget[]

export interface TemplateVars extends Record<string, string> {
  projectName: string
  scope: string
  nodeMajor: string
  contracts: string
  contractPath: string
  contractTypesOutput: string
  compositionDir: string
  harnessCommand: string
  packageManager: string
  pnpmVersion: string
  reviewModel: string
  constructVersion: string
}

export interface TemplateMount {
  group: string
  into?: string
  onlyWhenEmpty?: boolean
}

export type TemplateGroup = string | TemplateMount

export interface ServeRecord {
  command: string
  url: string
  readyTimeoutMs: number
}

export interface VisualRecord {
  name: string
  styles: string[]
  markup: string[]
  logic: string[]
}

export interface Preset {
  id: PresetId
  label: string
  description: string
  groups: TemplateGroup[]
  contracts: boolean
  available: boolean
  stack: 'node'
  serve?: ServeRecord
  vars: (report: DetectReport, projectName: string, policy: WorkspaceImports | null) => Partial<TemplateVars>
  policy?: (report: DetectReport, projectName: string, recorded: WorkspaceImports | null) => WorkspaceImports
}

const EXPRESS_APP = 'stacks/express-api/app'
const EXPRESS_REPO = 'stacks/express-api/repo'
const HTTP_CONTRACT = 'stacks/http-contract'
const WEB_FRONTEND = 'stacks/web-frontend'
const SERVE_READY_TIMEOUT_MS = 30_000
const API_SERVE: ServeRecord = { command: 'pnpm dev', url: 'http://localhost:3000/', readyTimeoutMs: SERVE_READY_TIMEOUT_MS }
const VITE_SERVE: ServeRecord = { command: 'pnpm dev', url: 'http://localhost:5173/', readyTimeoutMs: SERVE_READY_TIMEOUT_MS }

interface WorkspacePackage {
  dir: string
  name: string
}

export type WorkspaceImports = Record<string, string[]>

const DEPLOYABLE_DIR = 'apps/'

function sampleWorkspace(scope: string): WorkspacePackage[] {
  return [
    { dir: 'packages/shared', name: `${scope}/shared` },
    { dir: 'apps/api', name: `${scope}/api` },
  ]
}

function quote(value: string): string {
  return `'${value}'`
}

export function workspacePackagesFor(report: DetectReport, projectName: string): WorkspacePackage[] {
  const packages = report.workspacePackages.length > 0 ? report.workspacePackages : sampleWorkspace(`@${projectName}`)
  return [...packages].sort((a, b) => a.dir.localeCompare(b.dir))
}

function kindDefaultFor(pkg: WorkspacePackage, names: string[]): string[] {
  return pkg.dir.startsWith(DEPLOYABLE_DIR) ? names.filter(name => name !== pkg.name) : []
}

export function resolveWorkspaceImports(packages: WorkspacePackage[], recorded: WorkspaceImports | null): WorkspaceImports {
  const names = packages.map(pkg => pkg.name)
  const derived = Object.fromEntries(packages.map(pkg => [pkg.dir, recorded?.[pkg.dir] ?? kindDefaultFor(pkg, names)]))
  return { ...recorded, ...derived }
}

export function keysGivenADefault(packages: WorkspacePackage[], recorded: WorkspaceImports | null): string[] {
  return packages.map(pkg => pkg.dir).filter(dir => recorded?.[dir] == null)
}

export function renderWorkspacePolicy(packages: WorkspacePackage[], imports: WorkspaceImports): { workspacePackages: string, allowedWorkspaceImports: string } {
  const lines = packages.map(pkg => `  ${quote(pkg.dir)}: [${(imports[pkg.dir] ?? []).map(quote).join(', ')}],`)
  return {
    workspacePackages: `[${packages.map(pkg => quote(pkg.name)).join(', ')}]`,
    allowedWorkspaceImports: `{\n${lines.join('\n')}\n}`,
  }
}

const PRESETS: Record<PresetId, Preset> = {
  'node-backend': {
    id: 'node-backend',
    label: 'Node.js backend',
    description: 'Express + TypeScript, contract-first HTTP API, composition root, harness',
    groups: [
      'base',
      'harness',
      HTTP_CONTRACT,
      { group: EXPRESS_APP, onlyWhenEmpty: true },
      { group: EXPRESS_REPO, onlyWhenEmpty: true },
      { group: 'presets/node-backend/sample', onlyWhenEmpty: true },
      'presets/node-backend/baseline',
    ],
    contracts: true,
    available: true,
    stack: 'node',
    serve: API_SERVE,
    vars: () => ({
      contractPath: 'contracts/api/openapi.yaml',
      contractTypesOutput: 'src/contracts/openapi.ts',
      contractTypesImport: './openapi.js',
      contractPathFromConfig: '../contracts/api/openapi.yaml',
      appRoot: '',
    }),
  },
  'node-frontend': {
    id: 'node-frontend',
    label: 'Node.js frontend',
    description: 'Vite + TypeScript, platform CSS rules, composition root, harness; no API contract',
    groups: [
      'base',
      'harness',
      { group: 'presets/node-frontend/sample', onlyWhenEmpty: true },
      'presets/node-frontend/baseline',
      WEB_FRONTEND,
    ],
    contracts: false,
    available: true,
    stack: 'node',
    serve: VITE_SERVE,
    vars: () => ({
      contractPath: '',
      contractTypesOutput: '',
    }),
  },
  'node-library': {
    id: 'node-library',
    label: 'Node.js library or CLI',
    description: 'TypeScript package with no HTTP contract: architecture policy, composition models, harness',
    groups: ['base', 'harness'],
    contracts: false,
    available: true,
    stack: 'node',
    vars: () => ({
      contractPath: '',
      contractTypesOutput: '',
    }),
  },
  'monorepo': {
    id: 'monorepo',
    label: 'pnpm monorepo',
    description: 'apps/* + packages/*, catalog:, contract types in packages/shared, dependency policy in lint',
    groups: [
      'base',
      'harness',
      HTTP_CONTRACT,
      { group: EXPRESS_APP, into: 'apps/api', onlyWhenEmpty: true },
      { group: EXPRESS_REPO, onlyWhenEmpty: true },
      { group: 'presets/monorepo/sample', onlyWhenEmpty: true },
      'presets/monorepo/baseline',
    ],
    contracts: true,
    available: true,
    stack: 'node',
    serve: API_SERVE,
    policy: (report, projectName, recorded) => resolveWorkspaceImports(workspacePackagesFor(report, projectName), recorded),
    vars: (report, projectName, policy) => {
      const packages = workspacePackagesFor(report, projectName)
      return {
        contractPath: 'contracts/api/openapi.yaml',
        contractTypesOutput: 'packages/shared/src/api/openapi.ts',
        contractTypesImport: `@${projectName}/shared`,
        contractPathFromConfig: '../../../contracts/api/openapi.yaml',
        appRoot: 'apps/api/',
        ...renderWorkspacePolicy(packages, policy ?? resolveWorkspaceImports(packages, null)),
      }
    },
  },
}

export const PRESET_IDS = Object.keys(PRESETS) as PresetId[]
export const PRESET_LIST = Object.values(PRESETS)

export function isPresetId(value: string): value is PresetId {
  return value in PRESETS
}

export function getPreset(id: PresetId): Preset {
  return PRESETS[id]
}

export function sampleMounts(preset: Preset): TemplateGroup[] {
  return preset.groups.filter(group => (typeof group === 'string' ? group : group.group).endsWith('/sample'))
}

export function sampleGroups(preset: Preset): string[] {
  return sampleMounts(preset).map(group => (typeof group === 'string' ? group : group.group))
}

export function groupsFor(preset: Preset, ai: AiTarget, review: ReviewProvider, hasWebPackage = false, mutations: MutationsRun = 'off', mcp = false): TemplateGroup[] {
  const detectedStacks = hasWebPackage && !preset.groups.includes(WEB_FRONTEND) ? [WEB_FRONTEND] : []
  return [...preset.groups, ...detectedStacks, ...aiGroups(ai), ...reviewGroups(review), ...mutationsGroups(mutations), ...(mcp ? mcpGroups(ai) : [])]
}

const MCP_GROUPS: Record<AiTarget, string[]> = {
  claude: ['ai/mcp-claude'],
  cursor: ['ai/mcp-cursor'],
  both: ['ai/mcp-claude', 'ai/mcp-cursor'],
}

export function mcpGroups(target: AiTarget): string[] {
  return MCP_GROUPS[target]
}

export const ATTACH_MCP = { group: 'ai/mcp-claude', target: '.mcp.json', server: 'construct' } as const

export function aiGroups(target: AiTarget): string[] {
  return target === 'both' ? ['ai/shared', 'ai/claude', 'ai/cursor'] : ['ai/shared', `ai/${target}`]
}

export const ATTACH_CARRIERS = {
  groups: ['ai/shared', 'ai/claude'],
  targets: [
    '.claude/commands/plan.md',
    '.claude/skills/implement/SKILL.md',
    '.claude/skills/intake/SKILL.md',
    '.claude/agents/architect.md',
    '.claude/agents/harness.md',
    '.claude/agents/implementer.md',
    'scripts/construct/implement.workflow',
    'scripts/construct/check-acceptance.mjs',
    'scripts/construct/browser-witness.mjs',
    'scripts/construct/geometry-witness.mjs',
    'scripts/construct/check-baseline.mjs',
    '.claude/skills/browser-lab/SKILL.md',
    'scripts/construct/browser-lab.mjs',
    '.claude/skills/construct-atlas/SKILL.md',
    '.claude/commands/attached-discover.md',
    'scripts/construct/daemon.mjs',
    'scripts/construct/daemon-adapter.schema.json',
    'scripts/construct/daemon-run.mjs',
    'scripts/construct/daemon.workflow',
    '.claude/skills/daemon/SKILL.md',
    '.agents/skills/add-client/SKILL.md',
    '.claude/skills/add-client/SKILL.md',
  ],
} as const

export const ATTACH_GUARD = { group: 'attach', target: '.construct/commit-guard.mjs', parser: '.construct/shell-parser.mjs', environmentPrint: '.construct/environment-print.mjs' } as const

export const ATTACH_WINDOW_HOOKS = { group: 'attach', target: '.construct/window-hooks.mjs', rules: '.construct/window-rules.md' } as const

export const SUCCESSORS: Readonly<Record<string, string>> = {
  'scripts/construct/implement.workflow.mjs': 'scripts/construct/implement.workflow',
}

export type ReviewProvider = 'claude' | 'none'

export const REVIEW_PROVIDERS: ReviewProvider[] = ['claude', 'none']

export type MutationsRun = 'ci' | 'off'

export const MUTATIONS_RUNS: MutationsRun[] = ['ci', 'off']

export const DEFAULT_REVIEW_MODEL = 'claude-sonnet-5'

export const MIKOSHI_PNPM = '12.10.1'

const FIRST_PATCHED_PNPM = '12.10.0'

const RELEASE_PARTS = [0, 1, 2]

function releaseParts(version: string): number[] {
  const parts = version.split(/[-+]/)[0]!.split('.')
  return RELEASE_PARTS.map(index => Number.parseInt(parts[index] ?? '0', 10) || 0)
}

function isBelow(version: string, floor: string): boolean {
  const [ours, theirs] = [releaseParts(version), releaseParts(floor)]
  const differing = RELEASE_PARTS.find(index => ours[index] !== theirs[index])
  return differing != null && ours[differing]! < theirs[differing]!
}

export function pinnedPnpm(onThePath: string | null): string {
  return onThePath == null || isBelow(onThePath, FIRST_PATCHED_PNPM) ? MIKOSHI_PNPM : onThePath
}

export function reviewGroups(provider: ReviewProvider): string[] {
  return provider === 'claude' ? ['ai/review'] : []
}

export function mutationsGroups(run: MutationsRun): string[] {
  return run === 'ci' ? ['ci/mutations'] : []
}

export function defaultProjectName(dir: string): string {
  const base = dir.split(/[\\/]/).filter(Boolean).at(-1) ?? 'project'
  return base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
}
