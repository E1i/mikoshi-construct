import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsedDescription, PLACES } from '../scripts/ports/client/described/schema.js'
import { RESET_FORMS } from '../scripts/ports/client/reset-date.js'
import { EXCLUDE_FILE, readAttachRecord, runAttach, runAttachUpgrade } from '../src/commands/attach/index.js'
import { writeAttachRecord } from '../src/commands/attach/record.js'
import { askDetach } from '../src/commands/detach/index.js'
import { runInit } from '../src/commands/init.js'
import { applySync } from '../src/commands/sync/index.js'
import { leadsOutsideTheRepository } from '../src/materialize/same-file.js'
import { AI_TARGETS, aiGroups } from '../src/presets/index.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'
import { useIsolatedHome } from './isolated-home.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const SKILL = '.agents/skills/add-client/SKILL.md'
const POINTER = '.claude/skills/add-client/SKILL.md'
const SKILL_TEMPLATE = 'templates/ai/shared/_agents/skills/add-client/SKILL.md'
const POINTER_TEMPLATE = 'templates/ai/claude/_claude/skills/add-client/SKILL.md'
const ONE_CLIENT = /claude|codex|opencode|cursor|gemini/i
const FIELDS_HEADING = '### The fields of a client description'
const UNKNOWN = { nope: 1 }
const WHEN = { type: 'x' }

const ui = createUi(resolveTheme({ plain: true }), silentWriter)
useIsolatedHome()

const PARENTS_WITH_AN_UNKNOWN_FIELD: Record<string, unknown> = {
  '': UNKNOWN,
  'folder': { folder: UNKNOWN },
  'folder.variables': { folder: { path: 'x', variables: [UNKNOWN] } },
  'stream': { stream: UNKNOWN },
  'stream.session': { stream: { session: UNKNOWN } },
  'stream.failure': { stream: { failure: UNKNOWN } },
  'stream.commands': { stream: { commands: [UNKNOWN] } },
  'stream.writes': { stream: { writes: [UNKNOWN] } },
  'stream.usage': { stream: { usage: UNKNOWN } },
  'stream.usage.counts': { stream: { usage: { when: WHEN, take: 'sum', cached: 'beside', counts: UNKNOWN } } },
  'stream.message': { stream: { message: UNKNOWN } },
  'stream.limit': { stream: { limit: UNKNOWN } },
}

function read(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function fieldsTheSchemaKnows(parent: string, holder: unknown): string[] {
  const raw = parent === '' ? holder : { id: 'x', program: 'x', ...holder as object }
  const parsed = parsedDescription(raw)
  const [, known] = /is not a field of a description; known: (.+)$/.exec('kind' in parsed ? parsed.reason : '') ?? []
  if (known === undefined)
    throw new Error(`the schema named no known fields under "${parent}"`)
  return known.split(', ').map(field => parent === '' ? field : `${parent}.${field}`)
}

function fieldsSection(): string {
  const [, section = ''] = read('docs/cli.md').split(`${FIELDS_HEADING}\n`)
  return section.split('\n## ')[0] ?? ''
}

describe('the text of the add-client skill', () => {
  const skill = read(SKILL_TEMPLATE)

  it('names the verification command and the one file it writes', () => {
    expect(skill).toContain('construct-intake verify-client <id> --model <model>')
    expect(skill).toContain('construct.clients/<id>.json')
  })

  it('names no single client', () => {
    expect(skill).not.toMatch(ONE_CLIENT)
  })

  it('links to the section of docs/cli.md that lists the fields', () => {
    expect(skill).toContain('docs/cli.md#the-fields-of-a-client-description')
    expect(fieldsSection()).not.toBe('')
  })

  it('is pointed to for the client that does not read .agents/skills', () => {
    expect(read(POINTER_TEMPLATE)).toContain(`Read ${SKILL} and follow it.`)
  })

  it('is this repository\'s own copy, as the pointer is', () => {
    expect(read(SKILL)).toBe(skill)
    expect(read(POINTER)).toBe(read(POINTER_TEMPLATE))
  })
})

describe('docs/cli.md explains every field of a client description', () => {
  for (const [parent, holder] of Object.entries(PARENTS_WITH_AN_UNKNOWN_FIELD)) {
    it(`under ${parent === '' ? 'the top' : parent}`, () => {
      const section = fieldsSection()
      for (const field of fieldsTheSchemaKnows(parent, holder))
        expect(section, field).toContain(`| \`${field}\` |`)
    })
  }

  it('and every place and form of a reset date', () => {
    const section = fieldsSection()
    for (const place of PLACES)
      expect(section, place).toContain(`\`{${place}}\``)
    for (const form of RESET_FORMS)
      expect(section, form).toContain(`\`${form}\``)
  })
})

const FULL_DESCRIPTION = {
  id: 'x',
  program: 'x',
  folder: { path: '.x', variables: [{ name: 'X_HOME', subfolder: '' }] },
  stream: {
    session: { when: {}, path: 'id' },
    failure: { when: WHEN, text: 'error', retryable: WHEN },
    commands: [{ when: WHEN, path: 'command', id: 'id', exit: 'exit', output: 'output' }],
    writes: [{ when: WHEN, path: 'file' }],
    usage: { when: WHEN, take: 'sum', cached: 'beside', counts: { input: 'a', cached: 'b', cacheWrite: 'c', output: 'd', reasoning: 'e' } },
    message: { when: WHEN, path: 'text' },
    limit: { openings: ['limit'], reset: RESET_FORMS[0] },
  },
}

type Holder = Record<string, unknown>

function fullDescriptionWithout(field: string): Holder {
  const copy = structuredClone(FULL_DESCRIPTION) as Holder
  const steps = field.split('.')
  const last = steps.pop()!
  const holder = steps.reduce<Holder>((at, step) => [at[step]].flat()[0] as Holder, copy)
  expect(holder, field).toHaveProperty(last)
  delete holder[last]
  return copy
}

describe('docs/cli.md says which fields inside an object may be left out', () => {
  const rows = [...fieldsSection().matchAll(/^\| `([\w.]+)` \| (.+) \|$/gm)].map(([, field, says]) => ({ field: field!, says: says! }))
  const inside = rows.filter(({ field }) => field.includes('.') && !/^stream\.\w+$/.test(field))

  it('the full description is accepted', () => {
    expect(parsedDescription(FULL_DESCRIPTION)).not.toHaveProperty('kind')
    expect(inside.length).toBeGreaterThan(0)
  })

  for (const { field, says } of inside) {
    it(`${field} is ${says.startsWith('optional:') ? 'optional' : 'required'}`, () => {
      const parsed = parsedDescription(fullDescriptionWithout(field))
      expect('kind' in parsed).toBe(!says.startsWith('optional:'))
    })
  }
})

describe('where the two skill folders are one through a link, the text is written and the pointer is not', () => {
  for (const [link, folder] of [['.claude/skills', '.agents/skills'], ['.agents/skills', '.claude/skills']] as const) {
    it(`${link} leads to ${folder}`, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'add-client-link-'))
      try {
        mkdirSync(path.join(dir, folder), { recursive: true })
        mkdirSync(path.join(dir, path.dirname(link)), { recursive: true })
        symlinkSync(path.join('..', folder), path.join(dir, link))
        const result = await runInit(ui, { dir, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })
        expect(result.status).toBe('done')
        expect(result.skipped).toContain(POINTER)
        expect(result.written).not.toContain(POINTER)
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))

        const manifestFile = path.join(dir, 'construct.json')
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as { files: Record<string, string> }
        expect(manifest.files).not.toHaveProperty([POINTER])
        rmSync(path.join(dir, SKILL))
        expect(applySync(dir, VERSION)?.written, 'a text the person removed stays removed').toEqual([])
        expect(existsSync(path.join(dir, SKILL))).toBe(false)

        delete manifest.files[SKILL]
        writeFileSync(manifestFile, JSON.stringify(manifest))
        const synced = applySync(dir, VERSION)
        expect(synced?.written).toContain(SKILL)
        expect(synced?.written).not.toContain(POINTER)
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
        expect(readFileSync(manifestFile, 'utf8')).not.toContain(POINTER)
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' })
}

function linkedRepository(link: string, folder: string, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'add-client-attach-link-'))
  mkdirSync(path.join(dir, folder), { recursive: true })
  mkdirSync(path.join(dir, path.dirname(link)), { recursive: true })
  symlinkSync(path.join('..', folder), path.join(dir, link))
  for (const [file, content] of Object.entries({ [`${folder}/mine/SKILL.md`]: 'mine\n', ...files })) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), content)
  }
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

describe('attach where the two skill folders are one through a link', () => {
  for (const [link, folder] of [['.claude/skills', '.agents/skills'], ['.agents/skills', '.claude/skills']] as const) {
    const onDisk = `${folder}/add-client/SKILL.md`
    const throughTheLink = `${link}/add-client/SKILL.md`

    it(`${link} leads to ${folder}: attach writes the text, an upgrade adds and keeps it, detach takes it away`, async () => {
      const dir = linkedRepository(link, folder)
      try {
        const result = await runAttach(ui, { dir, yes: true })
        expect(result.status).toBe('done')
        expect(result.created).toContain(onDisk)
        expect(result.created).not.toContain(throughTheLink)
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
        expect(git(dir, 'status', '--porcelain')).toBe('')

        expect(await runAttachUpgrade(ui, { dir, yes: true })).toMatchObject({ status: 'done', created: [], rewritten: [] })

        const record = readAttachRecord(dir)!
        delete record.files[onDisk]
        record.attachedVersion = '0.45.0'
        writeAttachRecord(dir, record)
        rmSync(path.join(dir, onDisk))
        expect(await runAttachUpgrade(ui, { dir, yes: true })).toMatchObject({ status: 'done', created: [onDisk] })
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
        expect(git(dir, 'status', '--porcelain')).toBe('')

        expect((await askDetach(ui, { dir, yes: true })).status).toBe('done')
        expect(existsSync(path.join(dir, onDisk))).toBe(false)
        expect(readFileSync(path.join(dir, link, 'mine/SKILL.md'), 'utf8')).toBe('mine\n')
        expect(git(dir, 'status', '--porcelain')).toBe('')
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it(`${link} leads to ${folder}: attach leaves a text the repository's own construct tracks`, async () => {
      const dir = linkedRepository(link, folder, { [onDisk]: 'theirs\n', 'construct.json': '{}' })
      try {
        const result = await runAttach(ui, { dir, yes: true })
        expect(result.status).toBe('done')
        expect(result.created).not.toContain(onDisk)
        expect(result.created).not.toContain(throughTheLink)
        expect(readFileSync(path.join(dir, onDisk), 'utf8')).toBe('theirs\n')
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it(`${link} leads to ${folder}: attach refuses over a text that is not its own`, async () => {
      const dir = linkedRepository(link, folder, { [onDisk]: 'theirs\n' })
      try {
        expect(await runAttach(ui, { dir, yes: true })).toMatchObject({ status: 'refused', refusal: 'collision' })
        expect(readFileSync(path.join(dir, onDisk), 'utf8')).toBe('theirs\n')
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

const LINKS_TO_WHAT_IS_NOT_THERE_YET = [
  { link: '.claude/skills', leadsTo: '../.agents/skills' },
  { link: '.agents/skills', leadsTo: '../.claude/skills' },
  { link: '.claude/skills/add-client', leadsTo: '../../.agents/skills/add-client' },
  { link: '.claude/skills/add-client/SKILL.md', leadsTo: '../../../.agents/skills/add-client/SKILL.md' },
]

function repositoryWithADanglingLink(link: string, leadsTo: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'add-client-dangling-'))
  mkdirSync(path.join(dir, path.dirname(link)), { recursive: true })
  symlinkSync(leadsTo, path.join(dir, link))
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

describe('where a link leads to a place that is not there yet, the text is written and the pointer is not', () => {
  for (const { link, leadsTo } of LINKS_TO_WHAT_IS_NOT_THERE_YET) {
    it(`init and sync: ${link} leads to ${leadsTo}`, async () => {
      const dir = repositoryWithADanglingLink(link, leadsTo)
      try {
        const result = await runInit(ui, { dir, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })
        expect(result.status).toBe('done')
        expect(result.skipped).toContain(POINTER)
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))

        const manifestFile = path.join(dir, 'construct.json')
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as { files: Record<string, string> }
        delete manifest.files[SKILL]
        writeFileSync(manifestFile, JSON.stringify(manifest))
        rmSync(realpathSync(path.join(dir, link)), { recursive: true })
        expect(existsSync(path.join(dir, link)), 'the link leads nowhere again').toBe(false)
        expect(applySync(dir, VERSION)?.written).toContain(SKILL)
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it(`attach, its upgrade and detach: ${link} leads to ${leadsTo}`, async () => {
      const dir = repositoryWithADanglingLink(link, leadsTo)
      try {
        expect((await runAttach(ui, { dir, yes: true })).status).toBe('done')
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
        expect(git(dir, 'status', '--porcelain')).toBe('')

        expect(await runAttachUpgrade(ui, { dir, yes: true })).toMatchObject({ status: 'done', created: [], rewritten: [] })

        expect((await askDetach(ui, { dir, yes: true })).status).toBe('done')
        expect(existsSync(path.join(dir, SKILL))).toBe(false)
        expect(readlinkSync(path.join(dir, link))).toBe(leadsTo)
        expect(git(dir, 'status', '--porcelain')).toBe('')
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('init follows a link whose text steps up from another link as the system does', async () => {
    const dir = repositoryWithADanglingLink('.claude/skills', '../a/b/sub/../.agents/skills')
    try {
      mkdirSync(path.join(dir, 'a/b'), { recursive: true })
      mkdirSync(path.join(dir, 'pkg'))
      symlinkSync('../../pkg', path.join(dir, 'a/b/sub'))
      const result = await runInit(ui, { dir, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })
      expect(result.skipped).toContain(POINTER)
      expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('init --mcp registers the server once where .mcp.json leads to a .cursor/mcp.json not there yet', async () => {
    const dir = repositoryWithADanglingLink('.mcp.json', '.cursor/mcp.json')
    try {
      const result = await runInit(ui, { dir, preset: 'node-library', name: 'scratch', ai: 'both', mcp: true, yes: true, dryRun: false })
      expect(result.status).toBe('done')
      expect(JSON.parse(readFileSync(path.join(dir, '.mcp.json'), 'utf8'))).toHaveProperty(['mcpServers', 'construct'])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('init ends on a link that leads to itself instead of following it for ever', async () => {
    const dir = repositoryWithADanglingLink('.claude/skills', 'skills')
    try {
      await expect(runInit(ui, { dir, preset: 'node-library', name: 'scratch', yes: true, dryRun: false })).rejects.toThrow(/ELOOP|ENOENT|EEXIST/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a place on the disk leads outside the repository', () => {
  it.each([
    ['../shared/SKILL.md', true],
    [path.win32.relative('C:\\repo', 'D:\\shared\\SKILL.md').split(path.win32.sep).join('/'), true],
    [SKILL, false],
    ['..shared/SKILL.md', false],
  ])('%s: %s', (onDisk, outside) => {
    expect(leadsOutsideTheRepository(onDisk)).toBe(outside)
  })
})

describe('init and attach write the skill', () => {
  for (const ai of AI_TARGETS) {
    it(`init writes it for the ai target ${ai}`, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'add-client-init-'))
      try {
        await runInit(ui, { dir, preset: 'node-library', name: 'scratch', ai, yes: true, dryRun: false })
        expect(readFileSync(path.join(dir, SKILL), 'utf8')).toBe(read(SKILL_TEMPLATE))
        expect(existsSync(path.join(dir, POINTER))).toBe(aiGroups(ai).includes('ai/claude'))
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('attach writes both files as the templates are, records and hides them', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'add-client-attach-'))
    const bin = mkdtempSync(path.join(tmpdir(), 'add-client-bin-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir })
      writeFileSync(path.join(dir, 'main.go'), 'package main\n')
      writeFileSync(path.join(bin, 'make'), '#!/bin/sh\n', { mode: 0o755 })
      const result = await runAttach(ui, { dir, harness: 'make check', requiredCheck: 'gate', yes: true, env: { PATH: bin } })
      expect(result.status).toBe('done')
      const recorded = Object.keys(readAttachRecord(dir)?.files ?? {})
      const hidden = readFileSync(path.join(dir, EXCLUDE_FILE), 'utf8').split('\n')
      for (const [target, template] of [[SKILL, SKILL_TEMPLATE], [POINTER, POINTER_TEMPLATE]] as const) {
        expect(readFileSync(path.join(dir, target), 'utf8'), target).toBe(read(template))
        expect(recorded, target).toContain(target)
        expect(hidden, target).toContain(target)
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(bin, { recursive: true, force: true })
    }
  })
})
