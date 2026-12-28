import { existsSync, readFileSync } from 'node:fs'

const MODULES_CONCEPT = new URL('./contract/factory/modules.json', import.meta.url)

function modulesPart(key) {
  const own = new URL(`./modules.${key}.json`, MODULES_CONCEPT)
  return existsSync(own) ? JSON.parse(readFileSync(own, 'utf8')) : JSON.parse(readFileSync(MODULES_CONCEPT, 'utf8'))[key]
}

const GRAPH = { exclusions: modulesPart('exclusions'), composition_imports: modulesPart('composition_imports') }

function exactly(file) {
  return `^${file.replaceAll('.', '\\.')}$`
}

function folder(glob) {
  return `^${glob.replace(/\/\*\*$/, '/')}`
}

const TEST_FOLDERS = GRAPH.exclusions.tests.map(folder)
const COMPOSITION = Object.entries(GRAPH.composition_imports).map(([module, importers]) => ({ module: exactly(module), importers: [...importers.map(exactly), ...TEST_FOLDERS] }))
const COMPOSITION_MODULES = COMPOSITION.map(({ module }) => module)

const BUS_CORE = '^scripts/core/(db|reducer|sqlite|stored|identifiers)\\.ts$'
const BUS_SERVICE = '^scripts/(?:nodes/[a-z]+|ladder)/([a-z]+)-(worker|executor|starter|root)\\.ts$'
const CORE_FILES_SRC_MAY_IMPORT = ['layout/bus-path', 'bus-readings', 'card/card-reads', 'events/events', 'layout/factory-paths', 'layout/handoff-dir', 'session/handoff-status', 'pr/merge-event', 'command-registry/owner-commands', 'pr/pr-readings', 'plan/plan-readings', 'ports/process-listing', 'ports/read-only-bus', 'session/roles']
const SRC_MAY_IMPORT = ['^scripts/cli/board-page/question-options\\.ts$', `^scripts/core/(${CORE_FILES_SRC_MAY_IMPORT.join('|')})\\.ts$`, '^scripts/owner/channel\\.ts$', '^scripts/policy/decisions/decisions\\.ts$', '^scripts/policy/live-decision\\.ts$', '^scripts/policy/touch-scope\\.ts$']
const COMMANDS = '^(scripts/owner/|src/commands/)'
const FORMER_EVENT_HOMES = '^src/commands/intake/(index|move)\\.ts$'
const FACTORY_SCRIPTS = ['^scripts/core/', '^scripts/ports/', '^scripts/policy/', '^scripts/nodes/', '^scripts/supervisor/', '^scripts/window/', '^scripts/intake/', '^scripts/cli/', '^scripts/morse/cli\\.ts$']

export default {
  forbidden: [
    {
      name: 'bus-core-imports-no-service',
      severity: 'error',
      from: { path: BUS_CORE },
      to: { path: BUS_SERVICE },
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
