import type { ShiftTask } from '../../../src/card/task-file.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { taskConflicts } from '../../nodes/launch/overlap.js'
import { sharedAppendFiles } from '../../nodes/launch/shared-files.js'
import { mainMergeInCardTree } from '../../ports/main-merge.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const PORTS = 'declarations/modules/ports.json'
const LADDER = 'declarations/modules/ladder.json'
const UI_EDGES = 'declarations/may-use/ui.json'
const FACTORY = GENERATED_FILES.factory.path
const BRANCH = 'feat/card-1'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

type Sides = Record<'base' | 'card' | 'main', string | null>

function put(tree: string, file: string, text: string | null): void {
  const target = path.join(tree, file)
  if (text === null) {
    rmSync(target, { force: true })
    return
  }
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, text)
}

function commitSide(tree: string, files: Readonly<Record<string, Sides>>, side: keyof Sides): string {
  for (const [file, sides] of Object.entries(files))
    put(tree, file, sides[side])
  git(tree, ['add', '-A'])
  git(tree, ['commit', '-q', '-m', side])
  return git(tree, ['rev-parse', 'HEAD'])
}

function bench(files: Readonly<Record<string, Sides>>) {
  const root = mkdtempSync(path.join(tmpdir(), 'row-registry-'))
  roots.push(root)
  const [origin, tree] = [path.join(root, 'origin.git'), path.join(root, 'tree')]
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['clone', '-q', origin, tree], { stdio: 'ignore' })
  git(tree, ['checkout', '-q', '-b', 'main'])
  commitSide(tree, files, 'base')
  git(tree, ['checkout', '-q', '-b', BRANCH])
  const head = commitSide(tree, files, 'card')
  git(tree, ['checkout', '-q', 'main'])
  commitSide(tree, files, 'main')
  git(tree, ['push', '-q', 'origin', 'main', BRANCH])
  git(tree, ['checkout', '-q', BRANCH])
  return { tree, head, card: { cardId: 1, branch: BRANCH, head, outsideTheCard: (): string[] => [] } }
}

function declared(fields: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify({ module: 'ports', layer: 'ports', ...fields }, null, 2)}\n`
}

function withPaths(...paths: string[]): string {
  return declared({ paths })
}

const ADDED_ON_BOTH_SIDES: Sides = {
  base: withPaths('scripts/ports/', 'scripts/a.ts'),
  card: withPaths('scripts/ports/', 'scripts/a.ts', 'scripts/card.ts'),
  main: withPaths('scripts/ports/', 'scripts/a.ts', 'scripts/main.ts'),
}

function noRebuild(): never {
  throw new Error('no rebuild was expected')
}

function task(id: number, touches: string[]): ShiftTask {
  return { id, file: `${id}.md`, branch: `feat/${id}`, touches, body: '' } as unknown as ShiftTask
}

const EVERY_CHANGE_ON_BOTH_SIDES_CONFLICTS: Readonly<Record<string, Sides>> = {
  '.gitattributes': { base: 'declarations/** -merge\n', card: 'declarations/** -merge\n', main: 'declarations/** -merge\n' },
}

function mergedByRow(base: string, card: string, main: string): string | null {
  const at = bench({ ...EVERY_CHANGE_ON_BOTH_SIDES_CONFLICTS, [PORTS]: { base, card, main } })
  const outcome = mainMergeInCardTree(git, () => at.tree, noRebuild)(at.card)
  if (outcome.kind === 'refused')
    throw new Error(outcome.why)
  return outcome.kind === 'inside' ? null : readFileSync(path.join(at.tree, PORTS), 'utf8')
}

function mergedPaths(base: string[], card: string[], main: string[]): unknown {
  const text = mergedByRow(withPaths(...base), withPaths(...card), withPaths(...main))
  return text === null ? null : (JSON.parse(text) as { paths: string[] }).paths
}

describe('a registry of rows at launch', () => {
  it('two cards sharing only a declarations/modules file do not overlap at launch', () => {
    const shared = sharedAppendFiles(REPO_ROOT)
    for (const file of [PORTS, UI_EDGES])
      expect(taskConflicts([task(1, [file, 'scripts/a.ts']), task(2, [file, 'scripts/b.ts'])], shared)).toEqual([])
    expect(taskConflicts([task(1, [PORTS, 'scripts/a.ts']), task(2, [PORTS, 'scripts/a.ts'])], shared)).toEqual(['1.md × 2.md: scripts/a.ts = scripts/a.ts'])
    expect(taskConflicts([task(1, ['declarations/generated/factory.json']), task(2, ['declarations/generated/factory.json'])], shared)).toHaveLength(1)
  })
})

describe('a registry of rows at the merge of main', () => {
  it('rows added on both sides of one declarations file are both kept by the merge of main', () => {
    const { tree, head, card } = bench({ [PORTS]: ADDED_ON_BOTH_SIDES })
    const outcome = mainMergeInCardTree(git, () => tree, noRebuild)(card)
    const merged = git(tree, ['rev-parse', 'HEAD'])
    expect(outcome).toEqual({ kind: 'merged', to: merged, tookMain: [], rebuilt: [] })
    expect(readFileSync(path.join(tree, PORTS), 'utf8')).toBe(withPaths('scripts/ports/', 'scripts/a.ts', 'scripts/card.ts', 'scripts/main.ts'))
    expect(git(tree, ['status', '--porcelain'])).toBe('')
    expect(git(tree, ['rev-list', '--parents', '-n', '1', merged]).split(' ')).toEqual([merged, head, git(tree, ['rev-parse', 'origin/main'])])
  })

  it('a field changed differently on both sides stays a conflict of the card', () => {
    const { tree, head, card } = bench({
      [PORTS]: { base: declared({ layer: 'ports' }), card: declared({ layer: 'core' }), main: declared({ layer: 'nodes' }) },
      [LADDER]: ADDED_ON_BOTH_SIDES,
    })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toEqual({ kind: 'inside', files: [PORTS] })
    expect(git(tree, ['rev-parse', 'HEAD'])).toBe(head)
    expect(git(tree, ['status', '--porcelain'])).toBe('')
  })

  it('a conflict in another file of the same merge is still the card\'s, and the row merge does not hide it', () => {
    const { tree, head, card } = bench({
      [PORTS]: ADDED_ON_BOTH_SIDES,
      'scripts/own.ts': { base: 'base\n', card: 'card\n', main: 'main\n' },
    })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toEqual({ kind: 'inside', files: ['scripts/own.ts'] })
    expect(git(tree, ['rev-parse', 'HEAD'])).toBe(head)
  })

  it('takes main on a conflicted file outside the card and keeps the rows of both sides beside it', () => {
    const { tree, card } = bench({
      [PORTS]: ADDED_ON_BOTH_SIDES,
      'docs/outside.md': { base: 'base\n', card: 'card\n', main: 'main\n' },
    })
    const outcome = mainMergeInCardTree(git, () => tree, noRebuild)({ ...card, outsideTheCard: files => files })
    expect(outcome).toMatchObject({ kind: 'merged', tookMain: ['docs/outside.md'] })
    expect(readFileSync(path.join(tree, 'docs/outside.md'), 'utf8')).toBe('main\n')
    expect(readFileSync(path.join(tree, PORTS), 'utf8')).toContain('scripts/card.ts')
  })

  it('a registry that one side deleted or that does not parse takes the road of a conflict', () => {
    const { tree, card } = bench({
      [PORTS]: { ...ADDED_ON_BOTH_SIDES, main: null },
      [LADDER]: { ...ADDED_ON_BOTH_SIDES, card: 'not json\n' },
    })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toEqual({ kind: 'inside', files: [LADDER, PORTS] })
    expect(existsSync(path.join(tree, PORTS))).toBe(true)
  })

  it('a registry both sides add is merged by row from an empty base, and stays a conflict when its fields differ', () => {
    const { tree, card } = bench({
      'scripts/own.ts': { base: 'base\n', card: 'card\n', main: 'base\n' },
      [UI_EDGES]: { base: null, card: declared({ may_use: ['a'] }), main: declared({ may_use: ['b'] }) },
    })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toMatchObject({ kind: 'merged', tookMain: [] })
    expect(git(tree, ['show', `HEAD:${UI_EDGES}`])).toBe(declared({ may_use: ['a', 'b'] }).trim())
    const differing = bench({
      'scripts/own.ts': { base: 'base\n', card: 'card\n', main: 'base\n' },
      [PORTS]: { base: null, card: declared({ layer: 'core' }), main: declared({ layer: 'nodes' }) },
    })
    expect(mainMergeInCardTree(git, () => differing.tree, noRebuild)(differing.card)).toEqual({ kind: 'inside', files: [PORTS] })
  })

  it('a conflicted list of rows outside the two folders is not merged by row', () => {
    const outside = 'declarations/generated/rows.json'
    const { tree, card } = bench({ [outside]: ADDED_ON_BOTH_SIDES, [PORTS]: ADDED_ON_BOTH_SIDES })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toEqual({ kind: 'inside', files: [outside] })
  })

  it('the generated files are rebuilt after the rows are merged', () => {
    const { tree, card } = bench({
      [PORTS]: ADDED_ON_BOTH_SIDES,
      [FACTORY]: { base: 'base\n', card: 'card\n', main: 'main\n' },
    })
    const outcome = mainMergeInCardTree(git, () => tree, (cwd) => {
      put(cwd, FACTORY, readFileSync(path.join(cwd, PORTS), 'utf8'))
      return { status: 0, stderr: '' }
    })(card)
    expect(outcome).toMatchObject({ kind: 'merged', tookMain: [], rebuilt: [FACTORY] })
    expect(git(tree, ['show', `HEAD:${FACTORY}`])).toBe(git(tree, ['show', `HEAD:${PORTS}`]))
    expect(git(tree, ['show', `HEAD:${FACTORY}`])).toContain('scripts/card.ts')
  })
})

describe('the rows of one list', () => {
  it('drops what either side removed and keeps what either side added', () => {
    expect(mergedPaths(['z', 'a', 'm', 'k'], ['z', 'a', 'k', 'card'], ['z', 'm', 'k', 'main'])).toEqual(['z', 'k', 'card', 'main'])
  })

  it('writes a row added on both sides once', () => {
    expect(mergedPaths(['z', 'a'], ['z', 'a', 'same', 'card'], ['z', 'a', 'same', 'main'])).toEqual(['z', 'a', 'same', 'card', 'main'])
  })

  it('puts a row of main where main keeps it, after the rows the card added there', () => {
    expect(mergedPaths(['z', 'a', 'm'], ['z', 'card', 'a', 'm'], ['z', 'main-1', 'main-2', 'a', 'm'])).toEqual(['z', 'card', 'main-1', 'main-2', 'a', 'm'])
    expect(mergedPaths(['z', 'a'], ['z', 'a', 'card'], ['first', 'z', 'a'])).toEqual(['first', 'z', 'a', 'card'])
  })

  it('keeps a sorted list sorted, and leaves an unsorted one in its own order', () => {
    expect(mergedPaths(['a', 'z'], ['a', 'm', 'z'], ['a', 'c', 'z'])).toEqual(['a', 'c', 'm', 'z'])
    expect(mergedPaths(['a', 'z'], ['z', 'a', 'm'], ['a', 'c', 'z'])).toEqual(['z', 'a', 'm', 'c'])
    expect(mergedPaths(['a', 'z'], ['a', 'm', 'z'], ['z', 'a', 'c'])).toEqual(['a', 'm', 'c', 'z'])
  })
})

describe('the fields of one registry file', () => {
  it('takes a field only one side changed, added or removed from that side', () => {
    const base = declared({ paths: ['p'], shared: ['s'], exclude: ['e'] })
    const card = declared({ layer: 'core', paths: ['p'], shared: ['s'], contract: ['c'] })
    const main = declared({ paths: ['p'], shared: ['s', 't'], exclude: ['e'] })
    expect(mergedByRow(base, card, main)).toBe(declared({ layer: 'core', paths: ['p'], shared: ['s', 't'], contract: ['c'] }))
    expect(mergedByRow(base, main, card)).toBe(declared({ layer: 'core', paths: ['p'], shared: ['s', 't'], contract: ['c'] }))
  })

  it('merges a list both sides added, and a list inside a field of lists', () => {
    expect(mergedByRow(declared({}), declared({ contract: ['card'] }), declared({ contract: ['main'] }))).toBe(declared({ contract: ['card', 'main'] }))
    const within = (lists: Record<string, string[]>): string => declared({ within: lists })
    expect(mergedByRow(within({ doctor: ['x'] }), within({ doctor: ['x', 'y'], board: ['b'] }), within({ doctor: ['x', 'z'] }))).toBe(within({ doctor: ['x', 'y', 'z'], board: ['b'] }))
    expect(mergedByRow(declared({}), within({ a: ['1'] }), within({ b: ['2'] }))).toBe(within({ a: ['1'], b: ['2'] }))
  })

  it('drops a row and a list that one side removed inside a field of lists', () => {
    const within = (lists: Record<string, string[]>): string => declared({ within: lists })
    expect(mergedByRow(within({ doctor: ['x', 'gone'], board: ['b'] }), within({ doctor: ['x', 'card'], board: ['b'] }), within({ doctor: ['x', 'gone', 'main'] }))).toBe(within({ doctor: ['x', 'card', 'main'] }))
  })

  it.each([
    ['one side removed the list the other changed', { paths: ['a'] }, {}, { paths: ['a', 'b'] }],
    ['one side made the list a text', { paths: ['a'] }, { paths: 'a' }, { paths: ['a', 'b'] }],
    ['a list holds more than strings', { paths: [1] }, { paths: [1, 2] }, { paths: [1, 3] }],
    ['a field inside an object differs on both sides', { in: { x: 1 } }, { in: { x: 2 } }, { in: { x: 3 } }],
  ])('is a conflict when %s', (_, base, card, main) => {
    expect(mergedByRow(declared(base), declared(card), declared(main))).toBeNull()
  })

  it('is a conflict when a side is no JSON object', () => {
    const whole: Sides = { base: withPaths('a'), card: withPaths('b'), main: withPaths('c') }
    const broken = Object.fromEntries(['{', '[]', 'null'].flatMap((text, index) => (['base', 'card', 'main'] as const).map(side => [`declarations/modules/${side}-${index}.json`, { ...whole, [side]: text }])))
    const { tree, card } = bench({ ...EVERY_CHANGE_ON_BOTH_SIDES_CONFLICTS, ...broken, [PORTS]: whole })
    expect(mainMergeInCardTree(git, () => tree, noRebuild)(card)).toEqual({ kind: 'inside', files: Object.keys(broken).sort() })
  })

  it('writes each list on one line or on many as the file keeps it', () => {
    const edges = (...rows: string[]): string => `{
  "module": "ui",
  "may_use": ["presets", ${rows.map(row => `"${row}"`).join(', ')}],
  "may_use_factory": [
    "core/z.js",
${rows.map(row => `    "core/${row}.js"`).join(',\n')}
  ],
  "none": [],
  "may_use_factory_within": {
    "doctor": ["policy/z.js", ${rows.map(row => `"core/${row}.js"`).join(', ')}]
  },
  "mixed": [
    1
  ],
  "empty": {}
}
`
    expect(mergedByRow(edges('base'), edges('card'), edges('main'))).toBe(edges('card', 'main'))
  })
})
