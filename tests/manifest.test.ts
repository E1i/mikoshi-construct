import type { TemplateVars } from '../src/presets/index.js'
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runDoctor } from '../src/commands/doctor/index.js'
import { buildManifest, DISCOVERY_MARKERS, MANIFEST_VERSION, readManifest, readMilestones, readShiftGate, recordedShas, recordSync, upgradeManifest, writeManifest } from '../src/manifest.js'
import { manifestResult } from './doctor-manifest-result.js'

const LEGACY_FIXTURE = path.join(import.meta.dirname, 'fixtures/manifest/legacy-0.1.x')

const VARS: TemplateVars = {
  projectName: 'fixture',
  scope: '@fixture',
  nodeMajor: '22',
  contracts: 'false',
  contractPath: '',
  contractTypesOutput: '',
  compositionDir: 'architecture/composition',
  harnessCommand: 'pnpm run quality',
  packageManager: 'pnpm',
  pnpmVersion: '12.4.2',
  reviewModel: '',
  constructVersion: '0.0.0-fixture',
}

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-manifest-'))
}

function currentManifest() {
  return buildManifest({ version: VARS.constructVersion, preset: 'node-backend', ai: 'claude', review: 'none', vars: VARS, written: [], ownedShas: {}, contracts: false, previous: null, policy: null })
}

function legacyRoot(): string {
  const root = scratch()
  cpSync(LEGACY_FIXTURE, root, { recursive: true })
  return root
}

describe('the manifest records where each discovery marker came from', () => {
  it('carries a schema version of its own, separate from the CLI version that wrote it', () => {
    const manifest = currentManifest()
    expect(manifest.manifestVersion).toBe(MANIFEST_VERSION)
    expect(manifest.manifestVersion).not.toBe(manifest.construct)
  })

  it('claims nothing at init: every marker names its file, and no marker is authored until discovery runs', () => {
    const manifest = currentManifest()
    expect(manifest.discovery.baseSha).toBeNull()
    expect(manifest.discovery.filledAt).toBeNull()
    expect(Object.keys(manifest.discovery.markers)).toEqual([...DISCOVERY_MARKERS])
    for (const marker of DISCOVERY_MARKERS) {
      expect(manifest.discovery.markers[marker].file).not.toBe('')
      expect(manifest.discovery.markers[marker].authoredBy).toBe('unknown')
      expect(manifest.discovery.markers[marker].sha).toBeNull()
    }
  })
})

describe('a manifest written by 0.1.x still reads', () => {
  it('normalises the flat discovery map into a marker record, keeping the file each marker names', () => {
    const manifest = readManifest(legacyRoot())
    expect(manifest?.discovery.markers.composition.file).toBe('docs/architecture/composition')
    expect(manifest?.discovery.markers.product.file).toBe('AGENTS.md')
    expect(manifest?.discovery.baseSha).toBeNull()
    expect(manifest?.discovery.filledAt).toBeNull()
    expect(manifest?.manifestVersion).toBe(MANIFEST_VERSION)
    expect(manifest?.construct).toBe('0.1.0')
  })

  it('reads every legacy marker as unknown, never as construct: a manifest with no provenance is no evidence that the tool wrote the prose', () => {
    const manifest = readManifest(legacyRoot())
    for (const marker of DISCOVERY_MARKERS)
      expect(manifest?.discovery.markers[marker].authoredBy).toBe('unknown')
  })

  it('lets doctor run on a repository initialised before provenance existed, instead of joining a path with an object', () => {
    const root = legacyRoot()
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'legacy', scripts: { quality: 'pnpm lint && pnpm typecheck && pnpm test' } }))
    const result = manifestResult(runDoctor(root))
    expect(result).not.toBeNull()
    expect(result?.provenance.map(reading => reading.authorship)).toEqual(DISCOVERY_MARKERS.map(() => 'unrecorded'))
  })

  it('leaves a manifest that already carries provenance untouched', () => {
    const root = scratch()
    const manifest = currentManifest()
    manifest.discovery = {
      baseSha: 'c0ffee',
      filledAt: '2026-09-17T00:00:00.000Z',
      markers: { ...manifest.discovery.markers, product: { file: 'AGENTS.md', authoredBy: 'construct', sha: 'abc123' } },
    }
    writeManifest(root, manifest)
    expect(readManifest(root)).toEqual(manifest)
    expect(upgradeManifest(manifest)).toEqual(manifest)
  })
})

describe('the milestone list is the project\'s', () => {
  it('reads the milestones construct.json lists, keeps them through a write, and reads none where there is no list or no construct.json', () => {
    const root = scratch()
    expect(readMilestones(root)).toBeUndefined()
    writeManifest(root, currentManifest())
    expect(readMilestones(root)).toBeUndefined()
    writeManifest(root, { ...currentManifest(), milestones: ['checkout', 'billing'] })
    writeManifest(root, readManifest(root)!)
    expect(readMilestones(root)).toEqual(['checkout', 'billing'])
  })
})

describe('the serve record is what the repository declares', () => {
  const DECLARED = { command: 'pnpm start', url: 'http://localhost:8080/', readyTimeoutMs: 5000 }
  const PRESET_DEFAULT = { command: 'pnpm dev', url: 'http://localhost:3000/', readyTimeoutMs: 30000 }

  function repeatedInit(previous: ReturnType<typeof currentManifest>, serve?: typeof DECLARED) {
    return buildManifest({ version: VARS.constructVersion, preset: 'node-backend', ai: 'claude', review: 'none', vars: VARS, written: [], ownedShas: {}, contracts: false, previous, policy: null, serve })
  }

  it('buildManifest keeps the declared serve of the previous record', () => {
    const previous = { ...currentManifest(), serve: DECLARED }
    expect(repeatedInit(previous, PRESET_DEFAULT).serve).toEqual(DECLARED)
    expect(repeatedInit(previous).serve).toEqual(DECLARED)
  })

  it('buildManifest keeps the visual adapter the repository declared by hand', () => {
    const visual = { name: 'sample', styles: ['look/**'], markup: [], logic: [] }
    expect(repeatedInit({ ...currentManifest(), visual }).visual).toEqual(visual)
    expect(repeatedInit(currentManifest()).visual).toBeUndefined()
  })

  it('buildManifest writes the default where the previous record declares no serve', () => {
    expect(repeatedInit(currentManifest(), PRESET_DEFAULT).serve).toEqual(PRESET_DEFAULT)
  })

  it('upgradeManifest keeps a well-formed serve through a write', () => {
    const root = scratch()
    writeManifest(root, { ...currentManifest(), serve: DECLARED })
    writeManifest(root, readManifest(root)!)
    expect(readManifest(root)?.serve).toEqual(DECLARED)
    expect(readManifest(root)?.manifestVersion).toBe(MANIFEST_VERSION)
  })

  it.each([
    ['not an object', 'pnpm dev'],
    ['no command', { url: DECLARED.url, readyTimeoutMs: 5000 }],
    ['a blank command', { ...DECLARED, command: ' ' }],
    ['no url', { command: DECLARED.command, readyTimeoutMs: 5000 }],
    ['a url that does not parse', { ...DECLARED, url: 'localhost 3000' }],
    ['a timeout as text', { ...DECLARED, readyTimeoutMs: '5000' }],
    ['a zero timeout', { ...DECLARED, readyTimeoutMs: 0 }],
    ['a fractional timeout', { ...DECLARED, readyTimeoutMs: 0.5 }],
  ])('upgradeManifest drops a malformed serve: %s', (_case, serve) => {
    const raw: unknown = { ...currentManifest(), serve }
    expect(upgradeManifest(raw).serve).toBeUndefined()
  })
})

describe('the shift gate is what the repository declares', () => {
  it('falls back to the harness command and names no handoff or matrix where construct.json declares no shift record', () => {
    const root = scratch()
    writeManifest(root, currentManifest())
    expect(readShiftGate(root)).toEqual({ prepush: ['pnpm run quality'], handoffWrite: null, codeMatrix: null })
  })

  it('reads the declared pre-push commands, handoff writer and code matrix, and drops a record with no pre-push command', () => {
    const root = scratch()
    writeManifest(root, { ...currentManifest(), shift: { prepush: ['pnpm run typecheck', ' '], handoffWrite: 'pnpm handoff:write', codeMatrix: 'architecture/code-matrix.md' } })
    expect(readShiftGate(root)).toEqual({ prepush: ['pnpm run typecheck'], handoffWrite: 'pnpm handoff:write', codeMatrix: 'architecture/code-matrix.md' })
    expect(upgradeManifest({ ...currentManifest(), shift: { prepush: [], codeMatrix: 'x.md' } }).shift).toBeUndefined()
  })

  it('names nothing where there is no construct.json', () => {
    expect(readShiftGate(scratch())).toEqual({ prepush: [], handoffWrite: null, codeMatrix: null })
  })
})

describe('the manifest records what sync wrote, beside what init wrote', () => {
  function syncedManifest() {
    const manifest = currentManifest()
    manifest.files = { 'AGENTS.md': 'init-sha-of-agents', 'architecture/principles.md': 'init-sha-of-principles' }
    manifest.sync = {
      ranAt: '2026-09-17T10:00:00.000Z',
      fromVersion: '0.1.0',
      toVersion: VARS.constructVersion,
      files: { 'AGENTS.md': 'sync-sha-of-agents' },
      variants: { 'AGENTS.md': 'existing' },
      blocks: {},
    }
    return manifest
  }

  it('leaves the frozen init branch alone and adds a branch of its own', () => {
    const manifest = currentManifest()
    expect(manifest.sync).toBeNull()
    expect(manifest.files).toEqual({})
    expect(manifest.construct).toBe(VARS.constructVersion)
  })

  it('reads the recorded sha from the sync branch when it has one, and from the init branch otherwise', () => {
    const root = scratch()
    writeManifest(root, syncedManifest())
    const manifest = readManifest(root)

    expect(manifest?.sync?.fromVersion).toBe('0.1.0')
    expect(manifest?.sync?.toVersion).toBe(VARS.constructVersion)
    expect(manifest?.sync?.ranAt).toBe('2026-09-17T10:00:00.000Z')
    expect(recordedShas(manifest!)).toEqual({
      'AGENTS.md': 'sync-sha-of-agents',
      'architecture/principles.md': 'init-sha-of-principles',
    })
    expect(recordedShas(manifest!)['AGENTS.md']).not.toBe(manifest?.files['AGENTS.md'])
  })

  it('normalises both earlier shapes: a 0.1.x manifest and one written before sync existed carry no sync record', () => {
    expect(readManifest(legacyRoot())?.sync).toBeNull()
    expect(upgradeManifest({ ...currentManifest(), sync: undefined }).sync).toBeNull()
    expect(upgradeManifest({ ...currentManifest(), sync: { files: { 'AGENTS.md': 'sha' } } }).sync).toBeNull()
    expect(upgradeManifest(syncedManifest()).manifestVersion).toBe(MANIFEST_VERSION)
    expect(upgradeManifest(syncedManifest()).sync?.files).toEqual({ 'AGENTS.md': 'sync-sha-of-agents' })
  })
})

describe('recording a sync run in the manifest', () => {
  const RAN_AT = '2026-09-17T12:00:00.000Z'

  it('writes the run and the owned sha of each path into the sync branch, and nothing else', () => {
    const before = currentManifest()
    before.construct = '0.1.0'
    const after = recordSync(before, { ranAt: RAN_AT, toVersion: VARS.constructVersion, files: { 'AGENTS.md': 'owned-sha' }, variants: { 'AGENTS.md': 'existing' } })

    expect(after.sync).toEqual({ ranAt: RAN_AT, fromVersion: '0.1.0', toVersion: VARS.constructVersion, files: { 'AGENTS.md': 'owned-sha' }, variants: { 'AGENTS.md': 'existing' }, blocks: {} })
    expect({ ...after, sync: null }).toEqual({ ...before, sync: null })
    expect(before.sync).toBeNull()
  })

  it('accumulates, so a later run never drops what an earlier one recorded', () => {
    const first = recordSync(currentManifest(), { ranAt: RAN_AT, toVersion: VARS.constructVersion, files: { 'AGENTS.md': 'first' } })
    const second = recordSync(first, { ranAt: '2026-09-18T12:00:00.000Z', toVersion: VARS.constructVersion, files: { 'CLAUDE.md': 'second' } })

    expect(second.sync?.files).toEqual({ 'AGENTS.md': 'first', 'CLAUDE.md': 'second' })
    expect(second.sync?.ranAt).toBe('2026-09-18T12:00:00.000Z')
    expect(recordSync(second, { ranAt: RAN_AT, toVersion: VARS.constructVersion, files: { 'AGENTS.md': 'rewritten' } }).sync?.files['AGENTS.md']).toBe('rewritten')
  })
})
