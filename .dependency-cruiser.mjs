import { readFileSync } from 'node:fs'

const FACTORY_CONTRACT = new URL('./contract/factory.json', import.meta.url)
const GRAPH = JSON.parse(readFileSync(FACTORY_CONTRACT, 'utf8')).modules

function exactly(file) {
  return `^${file.replaceAll('.', '\\.')}$`
}

function folder(glob) {
  return `^${glob.replace(/\/\*\*$/, '/')}`
}

const TEST_FOLDERS = GRAPH.exclusions.tests.map(folder)
const COMPOSITION = Object.entries(GRAPH.composition_imports).map(([module, importers]) => ({ module: exactly(module), importers: [...importers.map(exactly), ...TEST_FOLDERS] }))
const COMPOSITION_MODULES = COMPOSITION.map(({ module }) => module)
const COMPOSITION_ROOTS = GRAPH.composition_roots.map(exactly)

const BUS_CORE = '^scripts/core/(db|reducer|sqlite|stored|identifiers)\\.ts$'
const BUS_SERVICE = '^scripts/(?:nodes/[a-z]+|ladder)/([a-z]+)-(worker|executor|starter)\\.ts$'
const NODE = '^scripts/nodes/([^/]+)/'
const SAME_NODE = '^scripts/nodes/$1/'
const CORE_FILES_SRC_MAY_IMPORT = ['bus-path', 'bus-readings', 'card-readings', 'eddies', 'events', 'factory-paths', 'gh-callers', 'handoff-dir', 'layer-map', 'merge-event', 'owner-commands', 'pr-readings', 'plan-readings', 'verification', 'process-listing']
const SRC_MAY_IMPORT = [`^scripts/core/(${CORE_FILES_SRC_MAY_IMPORT.join('|')})\\.ts$`, '^scripts/owner/channel\\.ts$', '^scripts/policy/decisions/decisions\\.ts$', '^scripts/policy/live-decision\\.ts$', '^scripts/policy/touch-scope\\.ts$', '^scripts/nodes/restart/role-readings\\.ts$']
const COMMANDS = '^(scripts/owner/|src/commands/)'
const FORMER_EVENT_HOMES = '^src/commands/intake/(index|move)\\.ts$'
const LADDER = ['^scripts/ladder/', '^scripts/done/']

const CONTOURS = [
  { name: 'core', rank: 0, paths: ['^scripts/core/'] },
  { name: 'ports', rank: 1, paths: ['^scripts/ports/'] },
  { name: 'policy', rank: 2, paths: ['^scripts/policy/'] },
  { name: 'nodes', rank: 3, paths: ['^scripts/nodes/'] },
  { name: 'supervisor', rank: 4, paths: ['^scripts/supervisor/'] },
  { name: 'window', rank: 4, paths: ['^scripts/window/'] },
  { name: 'intake', rank: 4, paths: ['^scripts/intake/', '^src/card/', '^src/commands/intake/'] },
  { name: 'cli', rank: 5, paths: ['^scripts/cli/', '^src/commands/(board|cost)/', '^scripts/morse/cli\\.ts$'] },
]

const LADDER_IMPORTERS = CONTOURS.filter(contour => contour.name !== 'cli')
const FACTORY_SCRIPTS = CONTOURS.flatMap(contour => contour.paths).filter(path => path.startsWith('^scripts/'))

function pathsRightOf(contour) {
  return CONTOURS.filter(other => other.rank > contour.rank).flatMap(other => other.paths)
}

const nothingToTheRight = CONTOURS.filter(contour => pathsRightOf(contour).length > 0).map(contour => ({
  name: `${contour.name}-imports-nothing-to-its-right`,
  severity: 'error',
  from: { path: contour.paths },
  to: { path: pathsRightOf(contour), pathNot: COMPOSITION_MODULES },
}))

export default {
  forbidden: [
    ...nothingToTheRight,
    {
      name: 'bus-core-imports-no-service',
      severity: 'error',
      from: { path: BUS_CORE },
      to: { path: BUS_SERVICE },
    },
    {
      name: 'ladder-imports-only-core-and-ports',
      severity: 'error',
      from: { path: LADDER },
      to: { path: CONTOURS.filter(contour => contour.rank > 1).flatMap(contour => contour.paths) },
    },
    {
      name: 'no-factory-contour-imports-ladder',
      severity: 'error',
      from: { path: LADDER_IMPORTERS.flatMap(contour => contour.paths), pathNot: COMPOSITION_ROOTS },
      to: { path: LADDER },
    },
    {
      name: 'nodes-import-no-other-node',
      severity: 'error',
      from: { path: NODE },
      to: { path: '^scripts/nodes/', pathNot: SAME_NODE },
    },
    {
      name: 'src-imports-no-script',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^scripts/', pathNot: SRC_MAY_IMPORT },
    },
    {
      name: 'core-imports-no-factory',
      severity: 'error',
      from: { path: '^scripts/core/' },
      to: { path: COMMANDS },
    },
    {
      name: 'takes-event-names-from-core',
      severity: 'error',
      from: { path: FACTORY_SCRIPTS },
      to: { path: FORMER_EVENT_HOMES, dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'no-circular-bus-core',
      severity: 'error',
      from: { path: BUS_CORE },
      to: { circular: true, pathNot: COMPOSITION_MODULES },
    },
    ...COMPOSITION.map(({ module, importers }) => ({
      name: 'composition-module-only-from-its-listed-roots',
      severity: 'error',
      from: { pathNot: importers },
      to: { path: module },
    })),
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'node', 'default'],
    },
  },
}
