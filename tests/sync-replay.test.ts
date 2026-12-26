import type { Manifest } from '../src/manifest.js'
import type { PathClassification } from '../src/sync/classify.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runInit } from '../src/commands/init.js'
import { factsTheRepositoryEstablishes } from '../src/detect/facts.js'
import { readManifest, recordedShas, sha256, upgradeManifest } from '../src/manifest.js'
import { isWritable } from '../src/sync/classify.js'
import { replay } from '../src/sync/replay.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'

const ui = createUi(resolveTheme({ plain: true }), silentWriter)

const REPOSITORY = path.resolve(import.meta.dirname, '..')
const MATERIALIZED_BY_0_1_0 = path.join(import.meta.dirname, 'fixtures/sync/materialized-by-0.1.0/construct.json')

function frozenManifest(): Manifest {
  return upgradeManifest(JSON.parse(readFileSync(MATERIALIZED_BY_0_1_0, 'utf8')))
}

function replayFrozen(manifest: Manifest = frozenManifest()): PathClassification[] {
  return replay({ root: REPOSITORY, manifest, version: VERSION, facts: factsTheRepositoryEstablishes(REPOSITORY) }).classifications
}

function at(classifications: PathClassification[], target: string): PathClassification | undefined {
  return classifications.find(entry => entry.target === target)
}

function ofClass(classifications: PathClassification[], value: PathClassification['class']): string[] {
  return classifications.filter(entry => entry.class === value).map(entry => entry.target)
}

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-replay-'))
}

async function materialized(dir: string): Promise<Manifest> {
  await runInit(ui, { dir, preset: 'node-backend', name: 'scratch', yes: true, dryRun: false })
  return readManifest(dir)!
}

describe('replaying today\'s templates against the repository construct 0.1.0 materialized', () => {
  it('reads the version the manifest recorded and the version of the running CLI', () => {
    const report = replay({ root: REPOSITORY, manifest: frozenManifest(), version: VERSION, facts: factsTheRepositoryEstablishes(REPOSITORY) })
    expect(report.fromVersion).toBe('0.1.0')
    expect(report.toVersion).toBe(VERSION)
    expect(report.fromVersion).not.toBe(report.toVersion)
  })

  it('classifies a recorded path as anything but add, and every path exactly once', () => {
    const classifications = replayFrozen()
    const recorded = recordedShas(frozenManifest())
    expect(classifications.length).toBeGreaterThan(0)
    expect(new Set(classifications.map(entry => entry.target)).size).toBe(classifications.length)
    for (const entry of classifications.filter(entry => recorded[entry.target] != null))
      expect(entry.class, entry.target).not.toBe('add')
  })

  it('reads the files the tree already carried when init ran, which it skipped and never recorded, as conflict', () => {
    const classifications = replayFrozen()
    const recorded = recordedShas(frozenManifest())
    for (const target of ['.editorconfig', 'eslint.config.mjs', 'pnpm-workspace.yaml', 'tsconfig.json', 'vitest.config.ts']) {
      expect(recorded[target], target).toBeUndefined()
      expect(at(classifications, target)?.class, target).toBe('conflict')
    }
  })

  it('reads a path today\'s templates produce that neither the record nor the tree carries as add', async () => {
    const onTheRealReplay = ofClass(replayFrozen(), 'add')
    const recorded = recordedShas(frozenManifest())
    for (const target of onTheRealReplay)
      expect(recorded[target], target).toBeUndefined()

    const dir = scratch()
    const manifest = await materialized(dir)
    const dropped = 'architecture/principles.md'
    rmSync(path.join(dir, dropped))
    const files = { ...manifest.files }
    delete files[dropped]
    const classifications = replay({ root: dir, manifest: { ...manifest, files }, version: VERSION, facts: factsTheRepositoryEstablishes(dir) }).classifications
    expect(at(classifications, dropped)?.class).toBe('add')
  })

  it('never reads a file carrying the construct block as conflict, whatever else has changed in it', () => {
    const classifications = replayFrozen()
    const recorded = recordedShas(frozenManifest())
    for (const target of ['AGENTS.md', 'CLAUDE.md']) {
      const today = readFileSync(path.join(REPOSITORY, target), 'utf8')
      expect(recorded[target], target).not.toBe(sha256(today))
      expect(at(classifications, target)?.strategy, target).toBe('append-block')
      expect(['keep', 'update', 'unknown'], target).toContain(at(classifications, target)?.class)
    }
    expect(readFileSync(path.join(REPOSITORY, 'AGENTS.md'), 'utf8')).not.toContain('_Not discovered yet')
  })

  it('reads the files carrying the construct block as unknown: the 0.1.0 record names no variant and neither variant reconstructs', () => {
    const classifications = replayFrozen()
    for (const target of ['AGENTS.md', 'CLAUDE.md']) {
      const entry = at(classifications, target)
      expect(entry?.class, target).toBe('unknown')
      expect(entry?.variant ?? null, target).toBeNull()
      expect(entry?.writeEffect, target).toBeNull()
      expect(isWritable(entry!), target).toBe(false)
    }
  })

  it('reads a recorded path today\'s templates no longer produce as orphaned', () => {
    const recorded = recordedShas(frozenManifest())
    for (const target of ofClass(replayFrozen(), 'orphaned'))
      expect(recorded[target], target).toBeDefined()

    const manifest = frozenManifest()
    const writtenByAGroupNoPresetCarriesAnyMore = 'README.md'
    const classifications = replayFrozen({
      ...manifest,
      files: { ...manifest.files, [writtenByAGroupNoPresetCarriesAnyMore]: 'a sha no template produces today' },
    })
    expect(at(classifications, writtenByAGroupNoPresetCarriesAnyMore)?.class).toBe('orphaned')
  })

  it('reads a recorded path the tree no longer carries as removed', () => {
    const manifest = frozenManifest()
    const deletedByTheOwner = 'architecture/there-is-no-such-file.md'
    const classifications = replayFrozen({
      ...manifest,
      files: { ...manifest.files, [deletedByTheOwner]: 'a sha of a file nobody kept' },
    })
    expect(at(classifications, deletedByTheOwner)?.class).toBe('removed')
  })
})

describe('the replay renders with the variables the manifest recorded', () => {
  it('stops and names every variable the manifest does not carry, and how to supply it', () => {
    const manifest = frozenManifest()
    const { nodeMajor, projectName, ...carried } = manifest.vars
    expect(nodeMajor).toBeDefined()
    expect(projectName).toBeDefined()

    let message = ''
    try {
      replayFrozen({ ...manifest, vars: carried })
    }
    catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('nodeMajor')
    expect(message).toContain('projectName')
    expect(message).toContain('construct.json')
    expect(message).toContain('"vars"')
  })

  it('takes constructVersion from the running CLI and never from the record', async () => {
    const dir = scratch()
    const manifest = await materialized(dir)
    expect(manifest.vars.constructVersion).toBe(VERSION)

    const stamped = replay({ root: dir, manifest, version: '99.0.0', facts: factsTheRepositoryEstablishes(dir) }).classifications.filter(entry => entry.class !== 'keep')
    expect(Object.fromEntries(stamped.map(entry => [entry.target, entry.class]))).toEqual({ 'AGENTS.md': 'template-moved-on', '.github/workflows/mutations.yml': 'update' })
    expect(readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toContain(`v${VERSION}`)
  })
})

describe('the stack rules follow the packages the repository carries', () => {
  const CSS_RULE = '.claude/rules/css.md'
  const ESLINT_CONFIG = 'eslint.config.mjs'

  function addPackage(root: string, dir: string, manifest: object): void {
    mkdirSync(path.join(root, dir), { recursive: true })
    writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify(manifest))
  }

  function replayedIn(root: string): PathClassification[] {
    return replay({ root, manifest: readManifest(root)!, version: VERSION, facts: factsTheRepositoryEstablishes(root) }).classifications
  }

  it('a monorepo gets .claude/rules/css.md with a web package apps/web and does not get it without one', async () => {
    const dir = scratch()
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    expect(at(replayedIn(dir), CSS_RULE)).toBeUndefined()

    addPackage(dir, 'apps/web', { name: '@scratch/web', devDependencies: { vite: '^8.0.0' } })
    expect(at(replayedIn(dir), CSS_RULE)?.class).toBe('add')
  })

  it('a monorepo record without the web packages variable replays, and gets the frontend bans once a web package appears', async () => {
    const dir = scratch()
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    const written = readManifest(dir)!
    expect(written.vars).not.toHaveProperty('webPackages')
    const replayOlder = (): ReturnType<typeof replay> => replay({ root: dir, manifest: written, version: VERSION, facts: factsTheRepositoryEstablishes(dir) })

    const before = replayOlder()
    expect(at(before.classifications, ESLINT_CONFIG)?.class).toBe('keep')
    expect(before.produced[ESLINT_CONFIG]).not.toContain('classList')

    addPackage(dir, 'apps/web', { name: '@scratch/web', devDependencies: { vite: '^8.0.0' } })
    const after = replayOlder()
    expect(at(after.classifications, ESLINT_CONFIG)?.class).toBe('update')
    expect(after.produced[ESLINT_CONFIG]).toContain('const WEB_PACKAGES = \'apps/web\'.split')
    expect(after.produced[ESLINT_CONFIG]).toContain('classList')
  })

  it('takes the web packages from the tree even when the record names others', async () => {
    const dir = scratch()
    addPackage(dir, 'apps/web', { name: '@scratch/web', devDependencies: { vite: '^8.0.0' } })
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    const written = readManifest(dir)!
    const namingOthers = { ...written, vars: { ...written.vars, webPackages: 'apps/web' } }

    rmSync(path.join(dir, 'apps/web'), { recursive: true })
    const { produced } = replay({ root: dir, manifest: namingOthers, version: VERSION, facts: factsTheRepositoryEstablishes(dir) })
    expect(produced[ESLINT_CONFIG]).not.toContain('WEB_PACKAGES')
  })

  it('init writes the rule into a monorepo that already has a web package, and the next replay keeps it', async () => {
    const dir = scratch()
    addPackage(dir, 'apps/web', { name: '@scratch/web', dependencies: { vue: '^3.0.0' } })
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    expect(recordedShas(readManifest(dir)!)[CSS_RULE]).toBeDefined()
    expect(at(replayedIn(dir), CSS_RULE)?.class).toBe('keep')
  })

  it('a single repository under node-library gets the rule from init and from sync when its root is the web package', async () => {
    const webFromTheStart = scratch()
    addPackage(webFromTheStart, '.', { name: 'scratch', dependencies: { vue: '^3.0.0' }, devDependencies: { vite: '^8.0.0' } })
    await runInit(ui, { dir: webFromTheStart, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })
    expect(recordedShas(readManifest(webFromTheStart)!)[CSS_RULE]).toBeDefined()

    const webLater = scratch()
    await runInit(ui, { dir: webLater, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })
    expect(at(replayedIn(webLater), CSS_RULE)).toBeUndefined()
    writeFileSync(path.join(webLater, 'index.html'), '')
    expect(at(replayedIn(webLater), CSS_RULE)?.class).toBe('add')
  })

  it('a css.md the owner wrote before the web package appeared is a conflict and is never written over', async () => {
    const dir = scratch()
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    writeFileSync(path.join(dir, CSS_RULE), 'the owner\'s own rules\n')
    addPackage(dir, 'apps/web', { name: '@scratch/web', devDependencies: { vite: '^8.0.0' } })
    const entry = at(replayedIn(dir), CSS_RULE)!
    expect(entry.class).toBe('conflict')
    expect(isWritable(entry)).toBe(false)
  })

  it('the rule stays in the tree as orphaned once the last web package is gone', async () => {
    const dir = scratch()
    addPackage(dir, 'apps/web', { name: '@scratch/web', dependencies: { vue: '^3.0.0' } })
    await runInit(ui, { dir, preset: 'monorepo', name: 'scratch', yes: true, dryRun: false })
    rmSync(path.join(dir, 'apps/web'), { recursive: true })
    const entry = at(replayedIn(dir), CSS_RULE)!
    expect(entry.class).toBe('orphaned')
    expect(isWritable(entry)).toBe(false)
  })
})

describe('a replay over a tree that is already what the templates produce', () => {
  it('reports every path as keep, sample code included, and writes nothing', async () => {
    const dir = scratch()
    const manifest = await materialized(dir)
    const before = readManifest(dir)

    const classifications = replay({ root: dir, manifest, version: VERSION, facts: factsTheRepositoryEstablishes(dir) }).classifications
    expect(classifications.length).toBeGreaterThan(0)
    expect(ofClass(classifications, 'keep')).toEqual(classifications.map(entry => entry.target))
    expect(at(classifications, 'src/app.ts')?.class).toBe('keep')
    expect(readManifest(dir)).toEqual(before)
  })

  it('never proposes sample code the repository was too full to receive', async () => {
    const dir = scratch()
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'already-a-repository' }))
    const manifest = await materialized(dir)

    const classifications = replay({ root: dir, manifest, version: VERSION, facts: factsTheRepositoryEstablishes(dir) }).classifications
    expect(at(classifications, 'src/app.ts')).toBeUndefined()
    expect(ofClass(classifications, 'add')).toEqual([])
  })
})
