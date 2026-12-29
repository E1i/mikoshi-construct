import type { AttachRecord } from '../src/commands/attach/index.js'
import type { DetachResult } from '../src/commands/detach/index.js'
import type { AiTarget } from '../src/presets/index.js'
import type { Ui } from '../src/ui/console.js'
import type { Prompter } from '../src/ui/prompts.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ATTACH_RECORD_FILE, EXCLUDE_FILE, readAttachRecord, runAttach, runAttachUpgrade, SETTINGS_FILE } from '../src/commands/attach/index.js'
import { askDetach } from '../src/commands/detach/index.js'
import { runInit } from '../src/commands/init.js'
import { readManifest, recordedShas, upgradeManifest } from '../src/manifest.js'
import { ATTACH_CARRIERS } from '../src/presets/index.js'
import { replay } from '../src/sync/replay.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'
import { useIsolatedHome } from './isolated-home.js'

const CLAUDE_FILE = '.mcp.json'
const CURSOR_FILE = '.cursor/mcp.json'
const ENTRY = { type: 'stdio', command: 'construct-intake', args: ['mcp'] }
const OWN_SERVER = { command: 'own-server', args: ['--stdio'] }
const OWN_CONSTRUCT = { command: 'my-own-construct' }
const WITH_COMMENT = '{\n  // mine\n  "mcpServers": {}\n}\n'

const ui = createUi(resolveTheme({ plain: true }), silentWriter)
useIsolatedHome()

function capturing(): { ui: Ui, output: () => string } {
  let text = ''
  return {
    ui: createUi(resolveTheme({ plain: true }), (chunk) => {
      text += chunk
    }),
    output: () => text,
  }
}

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' })
}

function scratch(): string {
  return mkdtempSync(path.join(tmpdir(), 'construct-mcp-'))
}

function repository(): string {
  const dir = scratch()
  git(dir, 'init', '-q')
  put(dir, 'index.js', 'export {}\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

function put(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), text)
}

function read(dir: string, file: string): string {
  return readFileSync(path.join(dir, file), 'utf8')
}

function has(dir: string, file: string): boolean {
  return existsSync(path.join(dir, file))
}

function initialised(dir: string, options: { ai?: AiTarget, mcp?: boolean } = {}, target: Ui = ui): ReturnType<typeof runInit> {
  return runInit(target, { dir, preset: 'node-library', name: 'scratch', yes: true, dryRun: false, ...options })
}

function attached(dir: string, mcp?: boolean, target: Ui = ui): ReturnType<typeof runAttach> {
  return runAttach(target, { dir, mcp, yes: true })
}

function detached(dir: string, target: Ui = ui): Promise<DetachResult> {
  return askDetach(target, { dir, yes: true })
}

function rewriteRecord(dir: string, change: (record: AttachRecord) => void): void {
  const record = readAttachRecord(dir)!
  change(record)
  put(dir, ATTACH_RECORD_FILE, JSON.stringify(record))
}

describe('init --mcp', () => {
  it('writes nothing and records nothing without the flag', async () => {
    const dir = scratch()
    await initialised(dir, { ai: 'both' })
    expect([has(dir, CLAUDE_FILE), has(dir, CURSOR_FILE)]).toEqual([false, false])
    expect(readManifest(dir)?.mcp).toBeUndefined()
    expect(JSON.parse(read(dir, 'construct.json'))).not.toHaveProperty('mcp')
  })

  const FILES_BY_TARGET: Record<AiTarget, string[]> = { claude: [CLAUDE_FILE], cursor: [CURSOR_FILE], both: [CLAUDE_FILE, CURSOR_FILE] }
  for (const [ai, files] of Object.entries(FILES_BY_TARGET) as [AiTarget, string[]][]) {
    it(`--ai ${ai} writes ${files.join(' and ')} and nothing else of the two`, async () => {
      const dir = scratch()
      await initialised(dir, { ai, mcp: true })
      expect([CLAUDE_FILE, CURSOR_FILE].filter(file => has(dir, file))).toEqual(files)
      for (const file of files)
        expect(JSON.parse(read(dir, file))).toEqual({ mcpServers: { construct: ENTRY } })
      expect(readManifest(dir)?.mcp).toBe(true)
    })
  }

  it('keeps the user\'s own servers, their order and every other key', async () => {
    const dir = scratch()
    put(dir, CLAUDE_FILE, JSON.stringify({ version: 7, mcpServers: { own: OWN_SERVER }, name: 'mine' }))
    await initialised(dir, { mcp: true })
    const written = JSON.parse(read(dir, CLAUDE_FILE)) as Record<string, unknown>
    expect(written).toEqual({ version: 7, mcpServers: { own: OWN_SERVER, construct: ENTRY }, name: 'mine' })
    expect(Object.keys(written)).toEqual(['version', 'mcpServers', 'name'])
  })

  it('never replaces or completes the user\'s own entry named construct, and names it for review', async () => {
    const dir = scratch()
    const text = JSON.stringify({ mcpServers: { construct: OWN_CONSTRUCT } })
    put(dir, CLAUDE_FILE, text)
    const result = await initialised(dir, { mcp: true })
    expect(read(dir, CLAUDE_FILE)).toBe(text)
    expect(result.conflicts).toEqual([`${CLAUDE_FILE}: mcpServers.construct`])
    expect(result.skipped).toContain(CLAUDE_FILE)
    expect(recordedShas(readManifest(dir)!)[CLAUDE_FILE]).toBeUndefined()
  })

  for (const [name, text] of [['a comment', WITH_COMMENT], ['a list for mcpServers', '{"mcpServers":[]}'], ['a list for the document', '[]']]) {
    it(`leaves a file with ${name} byte for byte and says why`, async () => {
      const dir = scratch()
      put(dir, CLAUDE_FILE, text)
      const { ui: plain, output } = capturing()
      expect((await initialised(dir, { mcp: true }, plain)).status).toBe('done')
      expect(read(dir, CLAUDE_FILE)).toBe(text)
      expect(output()).toContain(PLAIN_LORE.initMcpUnreadable(CLAUDE_FILE))
    })
  }

  it('says nothing about an unreadable file when the entry is only held', async () => {
    const dir = scratch()
    put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { construct: OWN_CONSTRUCT } }))
    const { ui: plain, output } = capturing()
    await initialised(dir, { mcp: true }, plain)
    expect(output()).not.toContain(PLAIN_LORE.initMcpUnreadable(CLAUDE_FILE))
  })

  it('a second init keeps the recorded choice and the bytes, and --no-mcp turns the record off without touching the file', async () => {
    const dir = scratch()
    await initialised(dir, { mcp: true })
    const minified = JSON.stringify(JSON.parse(read(dir, CLAUDE_FILE)))
    put(dir, CLAUDE_FILE, minified)
    await initialised(dir)
    expect(readManifest(dir)?.mcp).toBe(true)
    expect(read(dir, CLAUDE_FILE)).toBe(minified)
    await initialised(dir, { mcp: false })
    expect(readManifest(dir)?.mcp).toBeUndefined()
    expect(read(dir, CLAUDE_FILE)).toBe(minified)
  })

  it('reads any recorded value but true as off', async () => {
    const dir = scratch()
    await initialised(dir)
    expect(upgradeManifest({ ...readManifest(dir)!, mcp: 'yes' }).mcp).toBeUndefined()
  })
})

describe('sync replays the recorded choice', () => {
  it('classifies the file as kept with the choice, still kept beside a server of the user, and as orphaned without it', async () => {
    const dir = scratch()
    await initialised(dir, { mcp: true })
    const manifest = readManifest(dir)!
    const classOf = (mcp: boolean | undefined): string | undefined =>
      replay({ root: dir, manifest: { ...manifest, mcp }, version: VERSION, facts: {} }).classifications.find(entry => entry.target === CLAUDE_FILE)?.class
    expect(classOf(true)).toBe('keep')
    expect(classOf(undefined)).toBe('orphaned')
    put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { own: OWN_SERVER, construct: ENTRY } }))
    expect(classOf(true)).toBe('keep')
  })
})

describe('attach --mcp then detach', () => {
  it('writes nothing, records nothing and excludes nothing without the flag', async () => {
    const dir = repository()
    await attached(dir)
    expect(has(dir, CLAUDE_FILE)).toBe(false)
    expect(readAttachRecord(dir)).not.toHaveProperty('mcp')
    expect(read(dir, EXCLUDE_FILE)).not.toContain(CLAUDE_FILE)
  })

  it('creates only .mcp.json, hides it from git, records the entry and is no carrier; detach deletes the file', async () => {
    const dir = repository()
    expect((await attached(dir, true)).status).toBe('done')
    expect(JSON.parse(read(dir, CLAUDE_FILE))).toEqual({ mcpServers: { construct: ENTRY } })
    expect(has(dir, CURSOR_FILE)).toBe(false)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    const record = readAttachRecord(dir)!
    expect(record.mcp).toEqual({ file: CLAUDE_FILE, entry: ENTRY, created: { file: true, servers: true } })
    expect(record.files).not.toHaveProperty(CLAUDE_FILE)
    expect(ATTACH_CARRIERS.targets).not.toContain(CLAUDE_FILE)

    const result = await detached(dir)
    expect(result.status).toBe('done')
    expect(result.removed).toContain(CLAUDE_FILE)
    expect(has(dir, CLAUDE_FILE)).toBe(false)
    expect(git(dir, 'status', '--porcelain')).toBe('')
  })

  const OWN_FILES: Record<string, string> = {
    'an own server, two spaces': `${JSON.stringify({ mcpServers: { own: OWN_SERVER } }, null, 2)}\n`,
    'an own server, tabs and no last newline': JSON.stringify({ mcpServers: { own: OWN_SERVER }, other: [1, 2] }, null, '\t'),
    'one line': JSON.stringify({ mcpServers: { own: OWN_SERVER } }),
    'an empty mcpServers': '{ "mcpServers": {} }\n',
    'no mcpServers': '{\n    "other": true\n}\n',
    'an empty object': '{}\n',
  }
  for (const [name, text] of Object.entries(OWN_FILES)) {
    it(`${name}: the file gains the entry beside what it holds, and detach returns its bytes`, async () => {
      const dir = repository()
      put(dir, CLAUDE_FILE, text)
      await attached(dir, true)
      const before = JSON.parse(text) as { mcpServers?: object }
      expect(JSON.parse(read(dir, CLAUDE_FILE))).toEqual({ ...before, mcpServers: { ...before.mcpServers, construct: ENTRY } })
      const { ui: plain, output } = capturing()
      const result = await detached(dir, plain)
      expect(read(dir, CLAUDE_FILE)).toBe(text)
      expect(result.removed).not.toContain(CLAUDE_FILE)
      expect(output()).toContain(PLAIN_LORE.detachMcpRemoved(CLAUDE_FILE))
    })
  }

  it('leaves the user\'s own entry named construct through attach and detach, unrecorded and not hidden', async () => {
    for (const own of [OWN_CONSTRUCT, ENTRY]) {
      const dir = repository()
      const text = JSON.stringify({ mcpServers: { construct: own } })
      put(dir, CLAUDE_FILE, text)
      const { ui: plain, output } = capturing()
      expect((await attached(dir, true, plain)).status).toBe('done')
      expect(output()).toContain(PLAIN_LORE.attachMcpHeld)
      expect(readAttachRecord(dir)).not.toHaveProperty('mcp')
      expect(read(dir, EXCLUDE_FILE)).not.toContain(CLAUDE_FILE)
      expect((await detached(dir)).status).toBe('done')
      expect(read(dir, CLAUDE_FILE)).toBe(text)
    }
  })

  it('keeps a file attach made when the user added a server to it, and takes out only the entry', async () => {
    const dir = repository()
    await attached(dir, true)
    put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { construct: ENTRY, own: OWN_SERVER } }))
    await detached(dir)
    expect(JSON.parse(read(dir, CLAUDE_FILE))).toEqual({ mcpServers: { own: OWN_SERVER } })
  })

  it('deletes a file attach made when the user took the entry out and left it empty', async () => {
    const dir = repository()
    await attached(dir, true)
    put(dir, CLAUDE_FILE, '{"mcpServers":{}}')
    expect((await detached(dir)).removed).toContain(CLAUDE_FILE)
    expect(has(dir, CLAUDE_FILE)).toBe(false)
  })

  const STAYS: { name: string, change: (dir: string) => void, line: string }[] = [
    { name: 'edited', change: dir => put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { construct: { ...ENTRY, args: ['mcp', '--x'] } } })), line: PLAIN_LORE.detachEditedStays(PLAIN_LORE.detachMcpEntry) },
    { name: 'given a comment', change: dir => put(dir, CLAUDE_FILE, WITH_COMMENT), line: PLAIN_LORE.detachEditedStays(PLAIN_LORE.detachMcpEntry) },
    { name: 'adopted by git', change: dir => void git(dir, 'add', '-f', CLAUDE_FILE), line: PLAIN_LORE.detachAdopted(PLAIN_LORE.detachMcpEntry) },
    { name: 'deleted', change: dir => rmSync(path.join(dir, CLAUDE_FILE)), line: PLAIN_LORE.detachAlreadyAbsent(PLAIN_LORE.detachMcpEntry) },
    { name: 'left with only a server of the user', change: dir => put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { own: OWN_SERVER } })), line: PLAIN_LORE.detachAlreadyAbsent(PLAIN_LORE.detachMcpEntry) },
  ]
  for (const { name, change, line } of STAYS) {
    it(`a file ${name} since attach stays as it is, is named, and detach goes on`, async () => {
      const dir = repository()
      await attached(dir, true)
      change(dir)
      const before = has(dir, CLAUDE_FILE) ? read(dir, CLAUDE_FILE) : null
      const { ui: plain, output } = capturing()
      const result = await detached(dir, plain)
      expect(result.status).toBe('done')
      expect(result.removed).not.toContain(CLAUDE_FILE)
      expect(has(dir, CLAUDE_FILE) ? read(dir, CLAUDE_FILE) : null).toBe(before)
      expect(output()).toContain(line)
    })
  }

  it('counts the file in the preview only when it goes', async () => {
    const previewed = async (own: boolean): Promise<string> => {
      const dir = repository()
      if (own)
        put(dir, CLAUDE_FILE, JSON.stringify({ mcpServers: { own: OWN_SERVER } }))
      await attached(dir, true)
      const { ui: plain, output } = capturing()
      const files = Object.keys(readAttachRecord(dir)!.files).length
      await askDetach(plain, { dir, yes: false })
      expect(has(dir, CLAUDE_FILE)).toBe(true)
      return output().includes(PLAIN_LORE.detachGoesFiles(files + 1)) ? 'counted' : output().includes(PLAIN_LORE.detachGoesFiles(files)) ? 'not counted' : 'neither'
    }
    expect(await previewed(false)).toBe('counted')
    expect(await previewed(true)).toBe('not counted')
  })

  for (const [name, change] of Object.entries<(record: AttachRecord) => void>({
    'names another file': record => void (record.mcp!.file = 'package.json'),
    'holds no entry': record => void Reflect.deleteProperty(record.mcp!, 'entry'),
    'does not say what it created': record => void Reflect.deleteProperty(record.mcp!, 'created'),
  })) {
    it(`refuses a record that ${name}, removing nothing`, async () => {
      const dir = repository()
      await attached(dir, true)
      rewriteRecord(dir, change)
      expect(await detached(dir)).toMatchObject({ status: 'refused', refusal: 'mcp-record' })
      expect([has(dir, CLAUDE_FILE), has(dir, ATTACH_RECORD_FILE)]).toEqual([true, true])
    })
  }
})

describe('attach --mcp refuses before anything is written', () => {
  const REFUSALS: { name: string, arrange: (dir: string) => void, refusal: string, line: string }[] = [
    {
      name: 'the file is tracked',
      arrange: (dir) => {
        put(dir, CLAUDE_FILE, '{}')
        git(dir, 'add', CLAUDE_FILE)
      },
      refusal: 'mcp-tracked',
      line: PLAIN_LORE.attachRefusedMcpTracked.what,
    },
    {
      name: 'the file is tracked and missing on disk',
      arrange: (dir) => {
        put(dir, CLAUDE_FILE, '{}')
        git(dir, 'add', CLAUDE_FILE)
        rmSync(path.join(dir, CLAUDE_FILE))
      },
      refusal: 'mcp-tracked',
      line: PLAIN_LORE.attachRefusedMcpTracked.what,
    },
    { name: 'the file has a comment', arrange: dir => put(dir, CLAUDE_FILE, WITH_COMMENT), refusal: 'mcp-unreadable', line: PLAIN_LORE.attachRefusedMcpUnreadable.what },
    { name: 'the file is a link', arrange: dir => symlinkSync('elsewhere.json', path.join(dir, CLAUDE_FILE)), refusal: 'mcp-unreadable', line: PLAIN_LORE.attachRefusedMcpUnreadable.what },
    { name: 'the index cannot be read', arrange: dir => void git(dir, 'update-index', '--index-version', '4'), refusal: 'mcp-index', line: PLAIN_LORE.attachRefusedMcpIndex.what },
  ]
  for (const { name, arrange, refusal, line } of REFUSALS) {
    it(name, async () => {
      const dir = repository()
      arrange(dir)
      const exclude = read(dir, EXCLUDE_FILE)
      const { ui: plain, output } = capturing()
      expect(await attached(dir, true, plain)).toMatchObject({ status: 'refused', refusal })
      expect(output()).toContain(line)
      expect([has(dir, '.construct'), has(dir, '.claude')]).toEqual([false, false])
      expect(read(dir, EXCLUDE_FILE)).toBe(exclude)
      expect((await attached(dir)).status).toBe('done')
    })
  }

  it('an upgrade refuses the flag, and without it keeps the entry and its record', async () => {
    const dir = repository()
    await attached(dir, true)
    const record = readAttachRecord(dir)!.mcp
    expect(await runAttachUpgrade(ui, { dir, mcp: true, yes: true })).toMatchObject({ status: 'refused', refusal: 'upgrade-flags' })
    rewriteRecord(dir, held => void (held.attachedVersion = '0.0.1'))
    expect((await runAttachUpgrade(ui, { dir, yes: true })).status).toBe('done')
    expect(readAttachRecord(dir)!.mcp).toEqual(record)
    expect(git(dir, 'status', '--porcelain')).toBe('')
  })

  it('a collision names the rerun with the flag kept', async () => {
    const dir = repository()
    put(dir, ATTACH_CARRIERS.targets[0], 'mine\n')
    const { ui: plain, output } = capturing()
    expect((await attached(dir, true, plain)).refusal).toBe('collision')
    expect(output()).toContain('--mcp')
  })
})

describe('attach --mcp rolls back what it wrote', () => {
  function changingAtConfirm(change: () => void): Prompter {
    return {
      lanes: async () => 1,
      mutations: async () => 'off',
      confirm: async () => {
        change()
        return true
      },
    } as Partial<Prompter> as Prompter
  }

  it('refuses when the file changed under the confirmation, leaving the new bytes and no carrier', async () => {
    const dir = repository()
    const result = await runAttach(ui, { dir, mcp: true, harness: 'none', yes: false }, changingAtConfirm(() => put(dir, CLAUDE_FILE, WITH_COMMENT)))
    expect(result).toMatchObject({ status: 'refused', refusal: 'mcp-unwritable' })
    expect(read(dir, CLAUDE_FILE)).toBe(WITH_COMMENT)
    expect([has(dir, '.construct'), has(dir, '.claude')]).toEqual([false, false])
  })

  for (const text of [null, JSON.stringify({ mcpServers: { own: OWN_SERVER } })]) {
    it(`takes the entry out again when the settings file fails after it, ${text === null ? 'deleting the file it made' : 'returning the user\'s bytes'}`, async () => {
      const dir = repository()
      if (text !== null)
        put(dir, CLAUDE_FILE, text)
      const result = await runAttach(ui, { dir, mcp: true, harness: 'none', yes: false }, changingAtConfirm(() => put(dir, SETTINGS_FILE, 'not json')))
      expect(result).toMatchObject({ status: 'refused', refusal: 'settings-unreadable' })
      expect(has(dir, CLAUDE_FILE) ? read(dir, CLAUDE_FILE) : null).toBe(text)
    })
  }
})
