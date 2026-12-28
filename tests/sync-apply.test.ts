import type { DiscoveryMarker } from '../src/manifest.js'
import type { Strategy } from '../src/materialize/strategies.js'
import type { PathClass, PathClassification } from '../src/sync/classify.js'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { browserLabExcludedCommand, PROCESS_TABLE_COMMAND, SETTINGS_FILE } from '../src/commands/attach/settings.js'
import { discoveryProvenance } from '../src/commands/doctor/provenance.js'
import { runInit } from '../src/commands/init.js'
import { applySync, printSyncApply, runSync, SYNC_APPLY_EXIT, SYNC_JSON_SCHEMA_VERSION, syncApplyExit, syncApplyJson } from '../src/commands/sync/index.js'
import { factsTheRepositoryEstablishes } from '../src/detect/facts.js'
import { DISCOVERY_MARKERS, MANIFEST_VERSION, markerFile, readManifest, sha256, writeManifest } from '../src/manifest.js'
import { BLOCK_BEGIN, BLOCK_END, discoveryTags } from '../src/materialize/strategies.js'
import { isWritable, PATH_CLASSES } from '../src/sync/classify.js'
import { ownedSha, ownedText } from '../src/sync/ownership.js'
import { replay } from '../src/sync/replay.js'
import { planWrites } from '../src/sync/write.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'

const FIXTURE = path.join(import.meta.dirname, 'fixtures/sync/materialized-by-0.1.0')
const MANIFEST = 'construct.json'
const LOCAL_SETTINGS = SETTINGS_FILE
const MARKER_CARRYING_FILES = ['AGENTS.md', 'architecture/security-invariants.md', 'CLAUDE.md']
const EMOJI = /\p{Extended_Pictographic}/u
const LORE_VOCABULARY = ['GLITCH', 'FLATLINED', 'RELIC WRITE', 'BRAINDANCE', 'ENGRAM', 'BLACKWALL', 'WRITTEN', 'LEFT TO YOU', 'REPLAYED BY', 'Netrunner', 'ARASAKA']

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-apply-'))
}

function frozenTree(): string {
  const dir = scratch()
  cpSync(path.join(FIXTURE, MANIFEST), path.join(dir, MANIFEST))
  cpSync(path.join(FIXTURE, 'AGENTS.md.frozen'), path.join(dir, 'AGENTS.md'))
  cpSync(path.join(FIXTURE, 'CLAUDE.md.frozen'), path.join(dir, 'CLAUDE.md'))
  mkdirSync(path.join(dir, 'architecture'), { recursive: true })
  cpSync(path.join(FIXTURE, 'security-invariants.md.frozen'), path.join(dir, 'architecture/security-invariants.md'))
  return dir
}

function frozenTreeWithTheVariantRecorded(): string {
  const dir = frozenTree()
  const manifest = readManifest(dir)!
  writeManifest(dir, { ...manifest, variants: { 'AGENTS.md': 'default', 'CLAUDE.md': 'existing' } })
  return dir
}

function filesIn(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort()
}

function treeDigest(root: string): Record<string, string> {
  return Object.fromEntries(filesIn(root).map(file => [file, sha256(readFileSync(path.join(root, file), 'utf8'))]))
}

function read(root: string, target: string): string {
  return readFileSync(path.join(root, target), 'utf8')
}

function markerBody(document: string, marker: string): string | null {
  const open = `<!-- construct:discover:${marker} -->`
  const close = `<!-- /construct:discover:${marker} -->`
  const start = document.indexOf(open)
  const end = document.indexOf(close)
  return start === -1 || end < start ? null : document.slice(start + open.length, end)
}

function markerBodies(root: string): Record<DiscoveryMarker, string | null> {
  const carried = MARKER_CARRYING_FILES.filter(file => existsSync(path.join(root, file))).map(file => read(root, file))
  return Object.fromEntries(DISCOVERY_MARKERS.map(marker => [
    marker,
    carried.map(document => markerBody(document, marker)).find(body => body != null) ?? null,
  ])) as Record<DiscoveryMarker, string | null>
}

function outsideTheBlock(content: string): [string, string] {
  return [content.slice(0, content.indexOf(BLOCK_BEGIN)), content.slice(content.indexOf(BLOCK_END) + BLOCK_END.length)]
}

const MARKER_THE_TEMPLATE_MOVED_OUT: DiscoveryMarker = 'open-questions'

function outsideTheBlockWithTheMovedOutMarkerCarried(content: string): [string, string] {
  const [before, after] = outsideTheBlock(content)
  const [open, close] = discoveryTags(MARKER_THE_TEMPLATE_MOVED_OUT)
  const start = content.indexOf(open)
  if (start === -1 || start > content.indexOf(BLOCK_END))
    return [before, after]
  return [before, `\n\n${content.slice(start, content.indexOf(close) + close.length)}${after}`]
}

function producedBy(root: string): Record<string, string> {
  return replay({ root, manifest: readManifest(root)!, version: VERSION, facts: factsTheRepositoryEstablishes(root) }).produced
}

function packageJsonMissingAKey(root: string): string {
  const produced = JSON.parse(producedBy(root)['package.json']) as Record<string, unknown>
  const { scripts, ...withoutScripts } = produced
  expect(scripts).toBeDefined()
  const content = `${JSON.stringify(withoutScripts, null, 2)}\n`
  writeFileSync(path.join(root, 'package.json'), content)
  return content
}

describe('sync --apply over a tree whose discovery markers are filled', () => {
  it('carries the body of every discovery marker through byte for byte, and moves the block itself to what the templates produce', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    const before = markerBodies(dir)
    const blockFile = 'AGENTS.md'
    const wasInTheTree = read(dir, blockFile)
    const produced = producedBy(dir)[blockFile]

    const result = applySync(dir, VERSION)!
    expect(result.written).toContain(blockFile)
    const after = markerBodies(dir)
    for (const marker of DISCOVERY_MARKERS)
      expect(after[marker], marker).toBe(before[marker])

    const withABodyInAFile = DISCOVERY_MARKERS.filter(marker => (before[marker] ?? '').trim() !== '')
    expect(withABodyInAFile).toHaveLength(DISCOVERY_MARKERS.length - 1)
    expect(before.composition).toBeNull()
    expect(markerFile('composition', readManifest(dir)!.vars.compositionDir)).toBe('architecture/composition')

    const nowInTheTree = read(dir, blockFile)
    expect(nowInTheTree).not.toBe(wasInTheTree)
    expect(ownedText(blockFile, nowInTheTree)).toBe(ownedText(blockFile, produced))
    expect(ownedText(blockFile, nowInTheTree)).not.toBe(ownedText(blockFile, wasInTheTree))
    expect(outsideTheBlock(nowInTheTree)).toEqual(outsideTheBlockWithTheMovedOutMarkerCarried(wasInTheTree))
  })

  it('writes a block target by substitution, so no byte outside the construct block moves but a filled marker the template moved out, carried past its end', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    const before = Object.fromEntries(['AGENTS.md', 'CLAUDE.md'].map(target => [target, read(dir, target)]))
    applySync(dir, VERSION)
    for (const [target, content] of Object.entries(before)) {
      expect(outsideTheBlock(read(dir, target)), target).toEqual(outsideTheBlockWithTheMovedOutMarkerCarried(content))
      expect(ownedText(target, read(dir, target)), target).toBe(ownedText(target, producedBy(dir)[target]))
    }
  })
})

function withOpenQuestionsRecordedAsTheConstructWroteThem(dir: string): string {
  const body = markerBody(read(dir, 'AGENTS.md'), 'open-questions')!
  const manifest = readManifest(dir)!
  writeManifest(dir, { ...manifest, discovery: { ...manifest.discovery, markers: { ...manifest.discovery.markers, 'open-questions': { file: 'AGENTS.md', authoredBy: 'construct', sha: sha256(body.trim()) } } } })
  return body
}

function openQuestionsReading(dir: string): unknown {
  return discoveryProvenance(dir, readManifest(dir)!).find(reading => reading.marker === 'open-questions')
}

describe('a tree whose AGENTS.md still holds the filled open-questions block', () => {
  it('keeps the body in AGENTS.md byte for byte through sync --apply, twice, and doctor reads it as the construct wrote it', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    const body = withOpenQuestionsRecordedAsTheConstructWroteThem(dir)

    applySync(dir, VERSION)
    const afterOneRun = read(dir, 'AGENTS.md')
    applySync(dir, VERSION)

    expect(markerBody(read(dir, 'AGENTS.md'), 'open-questions')).toBe(body)
    expect(read(dir, 'AGENTS.md')).toBe(afterOneRun)
    expect(readManifest(dir)!.discovery.markers['open-questions'].file).toBe('AGENTS.md')
    expect(openQuestionsReading(dir)).toEqual({ marker: 'open-questions', file: 'AGENTS.md', authorship: 'construct' })
  })

  it('leaves AGENTS.md with only the pointer once discovery moves the block into the file sync wrote, and doctor reads the new file as the construct wrote it', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    const body = withOpenQuestionsRecordedAsTheConstructWroteThem(dir)
    applySync(dir, VERSION)

    const [open, close] = discoveryTags('open-questions')
    const agents = read(dir, 'AGENTS.md')
    writeFileSync(path.join(dir, 'AGENTS.md'), `${agents.slice(0, agents.indexOf(open)).trimEnd()}\n${agents.slice(agents.indexOf(close) + close.length).replace(/^\n+/, '\n')}`)
    const questions = read(dir, 'architecture/open-questions.md')
    writeFileSync(path.join(dir, 'architecture/open-questions.md'), `${questions.slice(0, questions.indexOf(open) + open.length)}${body}${questions.slice(questions.indexOf(close))}`)
    const manifest = readManifest(dir)!
    writeManifest(dir, { ...manifest, discovery: { ...manifest.discovery, markers: { ...manifest.discovery.markers, 'open-questions': { file: 'architecture/open-questions.md', authoredBy: 'construct', sha: sha256(body.trim()) } } } })

    expect(read(dir, 'AGENTS.md')).not.toContain(open)
    expect(read(dir, 'AGENTS.md')).toContain('[architecture/open-questions.md](architecture/open-questions.md)')
    expect(openQuestionsReading(dir)).toEqual({ marker: 'open-questions', file: 'architecture/open-questions.md', authorship: 'construct' })
    expect(runSync(dir, VERSION)!.classifications.find(entry => entry.target === 'AGENTS.md')?.class).not.toBe('conflict')
  })

  it('keeps an owner\'s edit reading as the owner\'s when discovery moves the block and changes only the file it records', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    const body = withOpenQuestionsRecordedAsTheConstructWroteThem(dir)
    applySync(dir, VERSION)
    const [open, close] = discoveryTags('open-questions')
    const questions = read(dir, 'architecture/open-questions.md')
    writeFileSync(path.join(dir, 'architecture/open-questions.md'), `${questions.slice(0, questions.indexOf(open) + open.length)}${body}- an owner's line\n${questions.slice(questions.indexOf(close))}`)
    const manifest = readManifest(dir)!
    writeManifest(dir, { ...manifest, discovery: { ...manifest.discovery, markers: { ...manifest.discovery.markers, 'open-questions': { ...manifest.discovery.markers['open-questions'], file: 'architecture/open-questions.md' } } } })

    expect(openQuestionsReading(dir)).toEqual({ marker: 'open-questions', file: 'architecture/open-questions.md', authorship: 'owner' })
  })
})

describe('what sync plans to write', () => {
  const STRATEGY_TARGET: Record<Strategy, string> = {
    'create': 'architecture/principles.md',
    'merge-json': 'package.json',
    'append-block': 'AGENTS.md',
    'merge-hooks': '.claude/settings.json',
  }

  function blockDocument(body: string): string {
    return `# Mine\n\nprose\n\n${BLOCK_BEGIN}\n${body}\n${BLOCK_END}\n`
  }

  it('plans a write exactly where isWritable holds: add, update and template-moved-on for create and append-block, add and update for merged hooks, never merged json', () => {
    for (const value of PATH_CLASSES) {
      for (const [strategy, target] of Object.entries(STRATEGY_TARGET) as [Strategy, string][]) {
        const classification: PathClassification = { target, strategy, class: value, keys: [], writeEffect: null }
        const present = { [target]: strategy === 'append-block' ? blockDocument('old') : 'present' }
        const produced = { [target]: strategy === 'append-block' ? blockDocument('new') : 'produced' }
        const plan = planWrites({ classifications: [classification], present, produced })

        const pending = ['add', 'update', 'template-moved-on'].includes(value)
        const writable = pending && strategy !== 'merge-json' && (strategy !== 'merge-hooks' || value === 'add' || value === 'update')
        expect(isWritable(classification), `${value} ${strategy}`).toBe(writable)
        expect(plan.writes.map(write => write.target), `${value} ${strategy}`).toEqual(writable ? [target] : [])
        expect(plan.refused.map(entry => entry.target), `${value} ${strategy}`).toEqual(writable || !pending ? [] : [target])
      }
    }
  })

  it('leaves a package.json whose owned keys make it update unwritten, unchanged and unrecorded', () => {
    const dir = frozenTree()
    const content = packageJsonMissingAKey(dir)
    const classification = runSync(dir, VERSION)!.classifications.find(entry => entry.target === 'package.json')
    expect(classification?.strategy).toBe('merge-json')
    expect(classification?.class).toBe('update')

    const result = applySync(dir, VERSION)!
    expect(result.written).not.toContain('package.json')
    expect(result.refused.map(entry => entry.target)).toContain('package.json')
    expect(read(dir, 'package.json')).toBe(content)
    expect(readManifest(dir)!.sync?.files['package.json']).toBeUndefined()
  })
})

describe('what sync --apply never touches', () => {
  it('leaves every keep, conflict, removed, orphaned and foreign path byte-identical, path by path', () => {
    const dir = frozenTree()
    const manifest = readManifest(dir)!
    const evidence = replay({ root: dir, manifest, version: VERSION, facts: factsTheRepositoryEstablishes(dir) })

    const alreadyWhatTheTemplatesProduce = 'architecture/checklists.md'
    writeFileSync(path.join(dir, alreadyWhatTheTemplatesProduce), evidence.produced[alreadyWhatTheTemplatesProduce])
    const noTemplateProducesItAnyMore = 'README.md'
    expect(evidence.produced[noTemplateProducesItAnyMore]).toBeUndefined()
    writeManifest(dir, { ...manifest, files: { ...manifest.files, [noTemplateProducesItAnyMore]: 'a sha no template produces today' } })
    writeFileSync(path.join(dir, noTemplateProducesItAnyMore), 'the construct wrote this once; it is mine now\n')
    const neverOurs = 'src/owner-wrote-this.ts'
    mkdirSync(path.join(dir, 'src'), { recursive: true })
    writeFileSync(path.join(dir, neverOurs), 'export const mine = true\n')
    packageJsonMissingAKey(dir)

    const untouchable = runSync(dir, VERSION)!.classifications.filter(entry => !isWritable(entry))
    expect(new Set(untouchable.map(entry => entry.class))).toEqual(new Set<PathClass>(['keep', 'conflict', 'unknown', 'removed', 'orphaned', 'update']))
    expect(untouchable.some(entry => entry.target === neverOurs), 'a file no record and no template carries is not a path sync considers at all').toBe(false)
    const before = Object.fromEntries([...untouchable.map(entry => entry.target), neverOurs]
      .filter(target => existsSync(path.join(dir, target)))
      .map(target => [target, read(dir, target)]))
    expect(Object.keys(before).length).toBeGreaterThan(3)
    expect(before[neverOurs]).toBeDefined()

    applySync(dir, VERSION)
    for (const [target, content] of Object.entries(before))
      expect(read(dir, target), target).toBe(content)
    for (const entry of untouchable.filter(entry => entry.class === 'removed'))
      expect(existsSync(path.join(dir, entry.target)), entry.target).toBe(false)
  })

  it('deletes nothing: the tree afterwards is the tree before plus exactly the add paths it wrote', () => {
    const dir = frozenTree()
    const before = filesIn(dir)
    const added = runSync(dir, VERSION)!.classifications.filter(entry => entry.class === 'add').map(entry => entry.target)

    const result = applySync(dir, VERSION)!
    const after = filesIn(dir)
    expect(added.length).toBeGreaterThan(0)
    for (const file of before)
      expect(after, file).toContain(file)
    expect(after.filter(file => !before.includes(file))).toEqual([...added, LOCAL_SETTINGS].sort())
    expect(result.written).toEqual(expect.arrayContaining(added))
    expect(result.written).not.toContain(LOCAL_SETTINGS)
  })
})

describe('the installed lab exclusion under sync', () => {
  const HOME = '/home/someone'
  const ENTRY = browserLabExcludedCommand(HOME)

  async function initialised(ai: 'claude' | 'cursor' = 'claude'): Promise<string> {
    const dir = scratch()
    await runInit(createUi(resolveTheme({ plain: true }), silentWriter), { dir, preset: 'node-backend', name: 'scratch', ai, yes: true, dryRun: false, home: HOME })
    rmSync(path.join(dir, LOCAL_SETTINGS), { force: true })
    return dir
  }

  function excludedIn(dir: string): unknown {
    return (JSON.parse(read(dir, LOCAL_SETTINGS)) as { sandbox?: { excludedCommands?: unknown } }).sandbox?.excludedCommands
  }

  function printed(result: ReturnType<typeof applySync>): string {
    const lines: string[] = []
    printSyncApply(createUi(resolveTheme({ plain: true }), text => lines.push(text)), result)
    return lines.join('\n')
  }

  it('sync apply writes the installed lab exclusion even with nothing else to write', async () => {
    const dir = await initialised()
    const manifest = read(dir, MANIFEST)

    const result = applySync(dir, VERSION, HOME)!

    expect(result.written).toEqual([])
    expect(result.browserLabExclusion).toEqual({ command: ENTRY, state: 'added' })
    expect(excludedIn(dir)).toEqual([ENTRY, PROCESS_TABLE_COMMAND])
    expect(read(dir, MANIFEST)).toBe(manifest)
    expect(syncApplyJson(result).browserLabExclusion).toBe('added')
    const output = printed(result)
    expect(output).toContain(PLAIN_LORE.initBrowserLabExcluded(ENTRY))
    expect(output).not.toContain(PLAIN_LORE.syncApplyNothingWritten)
    expect(syncApplyExit(result)).toBe(SYNC_APPLY_EXIT.written)
  })

  it('sync apply over a held exclusion that lacks the allow rule writes the rule and reports it added', async () => {
    const dir = await initialised()
    mkdirSync(path.join(dir, '.claude'), { recursive: true })
    writeFileSync(path.join(dir, LOCAL_SETTINGS), `${JSON.stringify({ sandbox: { excludedCommands: [ENTRY] } }, null, 2)}\n`)

    expect(applySync(dir, VERSION, HOME)!.browserLabExclusion).toEqual({ command: ENTRY, state: 'added' })
    expect(read(dir, LOCAL_SETTINGS)).toContain(`Bash(${ENTRY})`)
    expect(applySync(dir, VERSION, HOME)!.browserLabExclusion).toEqual({ command: ENTRY, state: 'held' })
  })

  it('sync apply leaves a tracked settings.local.json alone and says so', async () => {
    const dir = await initialised()
    const held = `${JSON.stringify({ model: 'opus' })}\n`
    writeFileSync(path.join(dir, LOCAL_SETTINGS), held)
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['add', '-f', LOCAL_SETTINGS], { cwd: dir })

    const result = applySync(dir, VERSION, HOME)!

    expect(read(dir, LOCAL_SETTINGS)).toBe(held)
    expect(result.browserLabExclusion).toEqual({ command: ENTRY, state: 'refused' })
    expect(printed(result)).toContain(PLAIN_LORE.initSettingsSkippedNoExclusion(ENTRY))
    expect(syncApplyExit(result)).toBe(SYNC_APPLY_EXIT.written)
  })

  it('leaves an unreadable settings.local.json alone and says so', async () => {
    const dir = await initialised()
    writeFileSync(path.join(dir, LOCAL_SETTINGS), '{ not json')

    const result = applySync(dir, VERSION, HOME)!

    expect(read(dir, LOCAL_SETTINGS)).toBe('{ not json')
    expect(printed(result)).toContain(PLAIN_LORE.initSettingsSkippedNoExclusion(ENTRY))
  })

  it('an entry already held is not added twice and the file stays byte for byte, and the other keys of a file it edits too', async () => {
    const dir = await initialised()
    const before = '{ "model":   "opus",\n  "n": 1.0 }\n'
    writeFileSync(path.join(dir, LOCAL_SETTINGS), before)

    const first = applySync(dir, VERSION, HOME)!
    const afterFirst = read(dir, LOCAL_SETTINGS)
    expect(first.browserLabExclusion?.state).toBe('added')
    expect(afterFirst.startsWith('{ "model":   "opus",\n  "n": 1.0,')).toBe(true)
    expect(excludedIn(dir)).toEqual([ENTRY, PROCESS_TABLE_COMMAND])

    const second = applySync(dir, VERSION, HOME)!
    expect(second.browserLabExclusion?.state).toBe('held')
    expect(read(dir, LOCAL_SETTINGS)).toBe(afterFirst)
    expect(printed(second)).toContain(PLAIN_LORE.syncApplyNothingWritten)
    expect(printed(second)).not.toContain(ENTRY)
  })

  it('sync without --apply stays read-only', async () => {
    const dir = await initialised()
    const tree = treeDigest(dir)

    runSync(dir, VERSION)

    expect(treeDigest(dir)).toEqual(tree)
    expect(existsSync(path.join(dir, LOCAL_SETTINGS))).toBe(false)
  })

  it('a repository whose construct carries no claude settings gets no file, as under init', async () => {
    const dir = await initialised('cursor')

    const result = applySync(dir, VERSION, HOME)!

    expect(result.browserLabExclusion).toBeNull()
    expect(existsSync(path.join(dir, LOCAL_SETTINGS))).toBe(false)
    expect(syncApplyJson(result)).not.toHaveProperty('browserLabExclusion')
  })
})

describe('what sync --apply records', () => {
  it('records the owned view of every path it wrote and leaves every other manifest field as it was', () => {
    const dir = frozenTree()
    const onDisk = JSON.parse(read(dir, MANIFEST)) as Record<string, unknown>
    const before = readManifest(dir)!

    const result = applySync(dir, VERSION)!
    const after = readManifest(dir)!

    expect(Object.keys(after.sync!.files).sort()).toEqual([...result.written].sort())
    for (const target of result.written)
      expect(after.sync!.files[target], target).toBe(ownedSha(target, read(dir, target)))
    expect(Date.parse(after.sync!.ranAt)).not.toBeNaN()
    expect(after.sync!.ranAt).toBe(result.ranAt)
    expect(after.sync!.fromVersion).toBe(before.construct)
    expect(after.sync!.toVersion).toBe(VERSION)

    expect(after.construct).toBe(before.construct)
    expect(after.createdAt).toBe(before.createdAt)
    expect(after.preset).toBe(before.preset)
    expect(after.ai).toBe(before.ai)
    expect(after.review).toEqual(before.review)
    expect(after.harness).toEqual(before.harness)
    expect(after.report).toEqual(before.report)
    expect(after.contracts).toEqual(before.contracts)
    expect(after.vars).toEqual(before.vars)
    expect(Object.keys(after.files)).toEqual(Object.keys(before.files))
    for (const [file, sha] of Object.entries(before.files))
      expect(after.files[file], file).toBe(sha)
    expect(after.discovery.baseSha).toBe(before.discovery.baseSha)
    expect(after.discovery.filledAt).toBe(before.discovery.filledAt)
    for (const marker of DISCOVERY_MARKERS)
      expect(after.discovery.markers[marker], marker).toEqual(before.discovery.markers[marker])
    expect({ ...after, sync: null }).toEqual(before)

    expect(onDisk.manifestVersion).toBeUndefined()
    expect(after.manifestVersion).toBe(MANIFEST_VERSION)
    expect(JSON.parse(read(dir, MANIFEST)).manifestVersion).toBe(MANIFEST_VERSION)
  })

  it('accumulates: a later run keeps what an earlier run recorded', async () => {
    const dir = scratch()
    await runInit(createUi(resolveTheme({ plain: true }), silentWriter), { dir, preset: 'node-backend', name: 'scratch', yes: true, dryRun: false })

    const written: string[] = []
    for (const target of ['architecture/principles.md', 'architecture/checklists.md']) {
      const manifest = readManifest(dir)!
      const { [target]: dropped, ...files } = manifest.files
      expect(dropped).toBeDefined()
      rmSync(path.join(dir, target))
      writeManifest(dir, { ...manifest, files })

      const result = applySync(dir, VERSION)!
      expect(result.written).toEqual([target])
      written.push(target)
      expect(Object.keys(readManifest(dir)!.sync!.files).sort()).toEqual([...written].sort())
    }
  })
})

describe('sync --apply twice', () => {
  it('reads back nothing to add or update, recreates no recorded path the tree does not carry, and writes nothing the second time', () => {
    const dir = frozenTree()
    const first = applySync(dir, VERSION)!
    expect(first.written.length).toBeGreaterThan(0)

    const afterwards = runSync(dir, VERSION)!
    expect(afterwards.counts.add).toBe(0)
    expect(afterwards.counts.update).toBe(0)
    const removed = afterwards.classifications.filter(entry => entry.class === 'removed').map(entry => entry.target)
    expect(removed).toContain('package.json')
    for (const target of removed)
      expect(existsSync(path.join(dir, target)), target).toBe(false)

    const tree = treeDigest(dir)
    const manifestBytes = read(dir, MANIFEST)
    const second = applySync(dir, VERSION)!
    expect(second.written).toEqual([])
    expect(read(dir, MANIFEST)).toBe(manifestBytes)
    expect(treeDigest(dir)).toEqual(tree)
  })
})

function renderApply(dir: string): { output: string, code: number } {
  const lines: string[] = []
  const ui = createUi(resolveTheme({ plain: true }), text => lines.push(text))
  const code = printSyncApply(ui, applySync(dir, VERSION))
  return { output: lines.join('').replaceAll(/\[[\d;]*m/g, ''), code }
}

describe('the apply report', () => {
  it('exits 0 when every pending path was written, 2 when a merged target was refused, and 1 without a construct.json', () => {
    expect(renderApply(frozenTree()).code).toBe(SYNC_APPLY_EXIT.written)

    const withAMergedTarget = frozenTree()
    packageJsonMissingAKey(withAMergedTarget)
    expect(renderApply(withAMergedTarget).code).toBe(SYNC_APPLY_EXIT.refused)

    const empty = scratch()
    expect(applySync(empty, VERSION)).toBeNull()
    expect(syncApplyExit(null)).toBe(SYNC_APPLY_EXIT.noManifest)
    expect(renderApply(empty).code).toBe(SYNC_APPLY_EXIT.noManifest)
    expect(filesIn(empty)).toEqual([])
  })

  it('names what it wrote, states the write effect a block target carries, and says a merged target is left to you', () => {
    const dir = frozenTreeWithTheVariantRecorded()
    packageJsonMissingAKey(dir)
    const { output } = renderApply(dir)

    expect(output).toContain('AGENTS.md')
    expect(output).toContain(PLAIN_LORE.syncWriteEffect['block-replaced-whole-discovery-bodies-carried-over'])
    expect(output).toContain('package.json')
    expect(output).toContain(PLAIN_LORE.syncMergedNotWritten)
    expect(output).toContain(PLAIN_LORE.syncApplyLeftToYou(1))
  })

  it('shows a path whose variant it cannot establish under a heading of its own, apart from what it refused', () => {
    const dir = frozenTree()
    packageJsonMissingAKey(dir)
    const lines = renderApply(dir).output.split('\n').map(line => line.trim())
    const unknownAt = lines.indexOf(PLAIN_LORE.syncApplyUnknown)
    const refusedAt = lines.indexOf(PLAIN_LORE.syncApplyRefused)

    expect(unknownAt).toBeGreaterThan(-1)
    expect(refusedAt).toBeGreaterThan(unknownAt)
    expect(lines.slice(unknownAt + 1, refusedAt).join(' ')).toContain('AGENTS.md')
    expect(lines.slice(unknownAt + 1, refusedAt).join(' ')).toContain(PLAIN_LORE.syncVariantUnknown('default'))
    expect(lines.slice(refusedAt + 1).join(' ')).toContain('package.json')
    expect(lines.slice(refusedAt + 1).join(' ')).not.toContain('AGENTS.md')
  })

  it('carries no emoji and no lore vocabulary with --plain', () => {
    const { output } = renderApply(frozenTree())
    expect(output).not.toMatch(EMOJI)
    for (const word of LORE_VOCABULARY)
      expect(output, word).not.toContain(word)
  })

  it('as json, carries the report plus what was written, what is pending and when the run happened', () => {
    const dir = frozenTree()
    packageJsonMissingAKey(dir)
    const result = applySync(dir, VERSION)!
    const json = syncApplyJson(result) as { schemaVersion: number, fromVersion: string, toVersion: string, counts: Record<PathClass, number>, paths: unknown[], written: string[], pending: string[], ranAt: string }

    expect(json.schemaVersion).toBe(SYNC_JSON_SCHEMA_VERSION)
    expect(json.fromVersion).toBe('0.1.0')
    expect(json.toVersion).toBe(VERSION)
    expect(Object.keys(json.counts).sort()).toEqual([...PATH_CLASSES].sort())
    expect(json.paths.length).toBeGreaterThan(0)
    expect(json.written).toEqual(result.written)
    expect(json.pending).toEqual(['package.json'])
    expect(Date.parse(json.ranAt)).not.toBeNaN()
    expect(JSON.stringify(json)).not.toContain(PLAIN_LORE.syncApplyTitle)
  })
})
