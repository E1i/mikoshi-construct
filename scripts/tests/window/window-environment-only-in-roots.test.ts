import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { debtFiles } from '../../contract/debt-counters.js'
import { COMPOSITION_ROOTS } from '../../contract/factory/modules.js'
import { LOOP_SCRIPT_NAME, WINDOW_SCRIPTS } from '../../window/miko.js'
import { handToRoot } from '../../window/root-handover.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const HOOKS = path.join(REPO_ROOT, '.claude/hooks')
const WINDOW_DIR = 'scripts/window'
const WINDOW_ENVIRONMENT = `debt:env:${WINDOW_DIR}`
const MEASURE_TIMEOUT = 180_000
const HOOK_STARTS = /'scripts', 'window', '([\w-]+)\.ts'/g
const RELAYED = /RELAYED_SCRIPTS = \[([^\]]*)\]/
const QUOTED = /'([\w-]+)'/g

const windowFile = (name: string): string => `${WINDOW_DIR}/${name}.ts`

function startedByTheHooks(): string[] {
  const texts = readdirSync(HOOKS).filter(name => name.endsWith('.mjs')).map(name => readFileSync(path.join(HOOKS, name), 'utf8'))
  const named = texts.flatMap(text => [...text.matchAll(HOOK_STARTS)].map(([, name]) => name!))
  const relayed = texts.flatMap(text => [...(RELAYED.exec(text)?.[1] ?? '').matchAll(QUOTED)].map(([, name]) => name!))
  return [...new Set([...named, ...relayed])].sort()
}

describe('the window reads its environment only in its roots', () => {
  const readers = debtFiles(REPO_ROOT).get(WINDOW_ENVIRONMENT) ?? []

  it('no file of scripts/window outside its roots reads process.env', () => {
    expect(readers).toEqual([])
  }, MEASURE_TIMEOUT)

  it('every window script the miko command names exists and is a root or has no environment', () => {
    const named = [LOOP_SCRIPT_NAME, ...WINDOW_SCRIPTS.map(([, script]) => script)].map(windowFile)
    expect(named.filter(file => !existsSync(path.join(REPO_ROOT, file)))).toEqual([])
    expect(named.filter(file => !COMPOSITION_ROOTS.includes(file) && readers.includes(file))).toEqual([])

    const hooked = startedByTheHooks()
    expect(hooked).toEqual(['compact-start', 'pre-compact', 'tab', 'turn-watch'])
    expect(hooked.map(name => windowFile(`${name}-root`)).filter(root => !existsSync(path.join(REPO_ROOT, root)) || !COMPOSITION_ROOTS.includes(root))).toEqual([])
  })
})

describe('a script a hook starts hands its process over to its root', () => {
  const HANDOVER = '../../window/root-handover.js'
  const ENTRIES: Readonly<Record<string, () => Promise<unknown>>> = {
    'compact-start': () => import('../../window/compact-start.js'),
    'pre-compact': () => import('../../window/pre-compact.js'),
    'tab': () => import('../../window/tab.js'),
  }
  const startedAs = process.argv[1]!

  afterEach(() => {
    process.argv[1] = startedAs
    vi.doUnmock(HANDOVER)
    vi.resetModules()
  })

  async function rootsHandedTo(name: string, script: string): Promise<string[]> {
    const handed: string[] = []
    vi.resetModules()
    vi.doMock(HANDOVER, () => ({ handToRoot: async (root: URL) => void handed.push(root.href) }))
    process.argv[1] = script
    await ENTRIES[name]!()
    return handed
  }

  it.each(Object.keys(ENTRIES))('%s hands over to its own root when it is the started script, and to none when it is imported', async (name) => {
    const own = path.join(REPO_ROOT, windowFile(name))
    expect(await rootsHandedTo(name, own)).toEqual([pathToFileURL(path.join(REPO_ROOT, windowFile(`${name}-root`))).href])
    expect(await rootsHandedTo(name, path.join(REPO_ROOT, windowFile('miko')))).toEqual([])
  }, 30_000)

  it('the root runs as the started script of the same process', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'root-handover-')))
    try {
      const root = path.join(dir, 'sample.mjs')
      writeFileSync(root, 'import { writeFileSync } from \'node:fs\'\nimport process from \'node:process\'\nwriteFileSync(new URL(\'./seen\', import.meta.url), [process.pid, process.argv[1]].join(\' \'))\n')
      await handToRoot(pathToFileURL(root))
      expect(readFileSync(path.join(dir, 'seen'), 'utf8')).toBe(`${process.pid} ${root}`)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
