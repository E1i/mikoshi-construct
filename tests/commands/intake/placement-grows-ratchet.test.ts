import type { DraftCard } from '../../../src/commands/intake/draft.js'
import type { RepositoryFacts } from '../../../src/commands/intake/facts.js'
import { describe, expect, it } from 'vitest'
import { GENERATED_FILES, RATCHET_FILE } from '../../../scripts/core/layout/factory-paths.js'
import { FACTORY_CONCEPT_FOLDER } from '../../../scripts/policy/touch-scope.js'
import { checkDraft, nonPathTouchRefusals, placementRefusals } from '../../../src/commands/intake/check.js'
import { parseDraft } from '../../../src/commands/intake/draft.js'

const CHECK = 'src/commands/intake/check.ts'
const TOUCH_SCOPE = 'scripts/policy/touch-scope.ts'
const OWNER_COMMANDS = 'scripts/core/command-registry/owner-commands.ts'
const NEW_RULE = 'scripts/policy/new-rule.ts'
const WINDOW_REQUESTS = 'scripts/window/window-requests.ts'
const NETWATCH = 'scripts/ports/netwatch.ts'
const PR_RECORD = 'scripts/ports/pr-record.ts'
const GROWN_ROW = 'boundary:intake->rules'
const ONLY_FALLS = 'every row of it only falls (D-1019), so intake admits no card that grows one: re-place the import in the nearest allowed home'

const GRAPH = {
  modules: {
    'intake': { owns: ['src/commands/intake/**'], contract: [], may_use: ['command-registry'], status: 'undecided', concepts: [] },
    'rules': { owns: [TOUCH_SCOPE, NEW_RULE], contract: [], may_use: [], status: 'undecided', concepts: [] },
    'command-registry': { owns: [OWNER_COMMANDS], contract: [OWNER_COMMANDS], may_use: [], status: 'decided', concepts: [] },
    'window': { owns: ['scripts/window/**'], contract: [], may_use: ['watch-tool', 'pr-record'], status: 'undecided', concepts: [] },
    'pr-record': { owns: [PR_RECORD], contract: [PR_RECORD], may_use: [], status: 'decided', concepts: [] },
    'watch-tool': { owns: ['scripts/ports/watch-tool.ts'], contract: [], may_use: [], status: 'tool', concepts: [] },
    'snapshot': { owns: ['scripts/ports/snapshot.ts'], contract: ['scripts/ports/snapshot.ts'], may_use: [], status: 'decided', concepts: [] },
  },
  composition_roots: ['src/program.ts', NETWATCH],
  composition_imports: {},
  exclusions: { tests: ['tests/**'] },
}

const RECORDS: Readonly<Record<string, string>> = {
  [`${FACTORY_CONCEPT_FOLDER}/modules.json`]: JSON.stringify(GRAPH),
  [RATCHET_FILE.path]: JSON.stringify({ [GROWN_ROW]: 6, threshold: 800 }),
  'contract/modules.modules.json': JSON.stringify(['outside the concept folder']),
}

const repository: RepositoryFacts & { read: (relative: string) => string | null, filesUnder: (directory: string) => string[] } = {
  exists: () => true,
  pathsNamed: () => [],
  commandResolves: () => true,
  testsCovering: () => [],
  read: relative => RECORDS[relative] ?? null,
  filesUnder: directory => Object.keys(RECORDS).filter(relative => relative.startsWith(`${directory}/`)),
}

const facts = { taken: new Set<number>(), parked: new Set<number>(), done: new Set<string>(), merged: new Set<string>(), repository }

const draft: DraftCard = { name: 'placed', kind: 'implement', milestone: 'netwatch', size: 'S', contour: 'cheap', decision: 'auto', touches: [CHECK], depends: [], blocks: [], creates: [], task: 'Change the code.', witnesses: ['`pnpm exec vitest run tests/a.test.ts` exits 0'], unclear: [] }

describe('intake refuses a placement that grows a ratchet row and names the nearest allowed home', () => {
  it('a placement whose required import grows a boundary row is refused, not marked unclear', () => {
    const placed = { ...draft, imports: [{ from: CHECK, to: NEW_RULE }] }
    expect(nonPathTouchRefusals([placed], repository)).toEqual([
      `placed: the placement grows ${GROWN_ROW} from 6 to 7 over ${RATCHET_FILE.path}: ${CHECK} imports ${NEW_RULE}; ${ONLY_FALLS}, intake itself or a module it may use (command-registry), or move the constant to a leaf`,
    ])
    expect(checkDraft([placed], [7], facts)[0]!.unclear).toEqual([])
  })

  it('a card whose window file imports netwatch.ts is refused and names an allowed home', () => {
    const refusals = nonPathTouchRefusals([{ ...draft, touches: [WINDOW_REQUESTS], imports: [{ from: WINDOW_REQUESTS, to: NETWATCH }] }], repository)
    expect(refusals).toEqual([
      `placed: the placement grows boundary:window->composition-root from 0 to 1 over ${RATCHET_FILE.path}: ${WINDOW_REQUESTS} imports ${NETWATCH}; ${ONLY_FALLS}, a non-root module of the same owner as ${NETWATCH} that window may use: pr-record`,
    ])
  })

  it('a witness test that imports the bus core is refused toward the bus fake', () => {
    expect(placementRefusals({ ...draft, imports: [{ from: 'scripts/tests/bus/a-new.test.ts', to: 'scripts/core/db.ts' }] }, repository)).toEqual([
      'placed: the witness scripts/tests/bus/a-new.test.ts imports scripts/core/db.ts of the bus core, and gate:bus only shrinks (D-1002, D-1019): run the witness on the bus fake',
    ])
    const unread = { ...repository, read: () => null }
    expect(placementRefusals({ ...draft, imports: [{ from: 'scripts/window/a.ts', to: 'scripts/core/db.ts' }] }, unread)).toEqual([])
  })

  it('a placement inside an allowed boundary row is admitted unchanged', () => {
    const allowed = { ...draft, imports: [{ from: CHECK, to: 'src/commands/intake/draft.ts' }, { from: 'src/program.ts', to: CHECK }, { from: CHECK, to: OWNER_COMMANDS }, { from: 'tests/a.test.ts', to: NEW_RULE }] }
    expect(nonPathTouchRefusals([allowed], repository)).toEqual([])
    const [placed] = checkDraft([allowed], [7], facts)
    const [unplaced] = checkDraft([draft], [7], facts)
    expect(placed!.unclear).toEqual([])
    expect({ ...placed!, imports: undefined }).toEqual({ ...unplaced!, imports: undefined })
  })

  it('the draft imports field names the row with its counts and both files', () => {
    const parsed = parseDraft(JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ ...draft, unclear: undefined, depends: undefined, blocks: undefined, creates: undefined, imports: [{ from: CHECK, to: NEW_RULE }, { from: 'src/commands/intake/draft.ts', to: NEW_RULE }] }] }))
    expect(parsed.kind).toBe('draft')
    const card = parsed.kind === 'draft' ? parsed.cards[0]! : draft
    expect(card.imports).toEqual([{ from: CHECK, to: NEW_RULE }, { from: 'src/commands/intake/draft.ts', to: NEW_RULE }])
    expect(placementRefusals(card, repository)).toEqual([
      `placed: the placement grows ${GROWN_ROW} from 6 to 8 over ${RATCHET_FILE.path}: ${CHECK} imports ${NEW_RULE}; src/commands/intake/draft.ts imports ${NEW_RULE}; ${ONLY_FALLS}, intake itself or a module it may use (command-registry), or move the constant to a leaf`,
    ])
  })

  it('a new row starts from zero, and an import into a composition root with no usable module beside it falls back to the importer', () => {
    expect(placementRefusals({ ...draft, imports: [{ from: TOUCH_SCOPE, to: CHECK }] }, repository)).toEqual([
      `placed: the placement grows boundary:rules->intake from 0 to 1 over ${RATCHET_FILE.path}: ${TOUCH_SCOPE} imports ${CHECK}; ${ONLY_FALLS}, rules itself, or move the constant to a leaf`,
    ])
    expect(placementRefusals({ ...draft, imports: [{ from: CHECK, to: 'src/program.ts' }] }, repository)).toEqual([
      `placed: the placement grows boundary:intake->composition-root from 0 to 1 over ${RATCHET_FILE.path}: ${CHECK} imports src/program.ts; ${ONLY_FALLS}, intake itself or a module it may use (command-registry), or move the constant to a leaf`,
    ])
  })

  it('a draft whose imports entry is not { from, to } is refused', () => {
    for (const imports of [[{ from: CHECK }], [{ from: CHECK, to: NEW_RULE, why: 'x' }], 'src/a.ts']) {
      const parsed = parseDraft(JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ ...draft, imports }] }))
      expect(parsed.kind === 'refused' ? parsed.reasons.join('\n') : '').toContain('\'imports\' must be a list of { "from"')
    }
  })

  it('a repository with no ratchet measures nothing, and an unreadable graph holds the card', () => {
    const imports = [{ from: CHECK, to: NEW_RULE }]
    const bare = { ...repository, read: () => null }
    expect(checkDraft([{ ...draft, imports }], [7], { ...facts, repository: bare })[0]!.unclear).toEqual([])
    expect(placementRefusals({ ...draft, imports }, bare)).toEqual([])
    const broken = { ...repository, read: (relative: string) => relative === RATCHET_FILE.path ? RECORDS[relative]! : '{}' }
    expect(checkDraft([{ ...draft, imports }], [7], { ...facts, repository: broken })[0]!.unclear.map(entry => entry.reason)).toEqual([
      `the imports of this card's placement cannot be measured: ${FACTORY_CONCEPT_FOLDER} holds no module graph; a person places the card`,
    ])
  })

  it('the graph comes from the concept files, not from the assembled contract beside them', () => {
    const imports = [{ from: CHECK, to: NEW_RULE }]
    const assembledOnly = { ...repository, filesUnder: () => [], read: (relative: string) => relative === GENERATED_FILES.factory.path ? JSON.stringify({ modules: GRAPH }) : RECORDS[relative] ?? null }
    expect(placementRefusals({ ...draft, imports }, assembledOnly)).toEqual([])
    expect(checkDraft([{ ...draft, imports }], [7], { ...facts, repository: assembledOnly })[0]!.unclear).toEqual([])
    expect(placementRefusals({ ...draft, imports }, repository)).not.toEqual([])
  })

  it('a modules file outside the concept folder does not enter the graph', () => {
    const imports = [{ from: CHECK, to: NEW_RULE }]
    expect(checkDraft([{ ...draft, imports }], [7], { ...facts, repository })[0]!.unclear).toEqual([])
    expect(placementRefusals({ ...draft, imports }, repository)).toHaveLength(1)
  })
})
