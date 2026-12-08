import type { StartReads } from '../../window/window-start-set.js'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CORE_FILE, HANDOFF_SOURCE, HOOK_TAIL_SOURCE, isUnscopedRule, WINDOW_START_BOUND, windowStartContext } from '../../window/window-start-set.js'

const REPO = path.resolve(import.meta.dirname, '../../..')
const ENTRY_FILE = 'CLAUDE.md'
const RULES_DIR = '.claude/rules'
const HOOK = path.join(REPO, '.claude/hooks/window-core.mjs')
const HANDOFF_AT_ITS_LIMIT = 'x'.repeat(6000)
const STARTUP = JSON.stringify({ source: 'startup', session_id: 'sess-start-context' })

function repoRead(file: string): string | null {
  try {
    return readFileSync(path.join(REPO, file), 'utf8')
  }
  catch {
    return null
  }
}

function windowCoreHookOutput(): string {
  const run = spawnSync(process.execPath, [HOOK], {
    input: STARTUP,
    env: { ...process.env, CONSTRUCT_CARD: undefined, MIKO_LOOP_PID: undefined, MIKO_EXIT_REQUEST: undefined, MIKO_WINDOW: '1', CLAUDE_PROJECT_DIR: REPO },
    encoding: 'utf8',
  })
  return (JSON.parse(run.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
}

function readsOf(files: Record<string, string>, rules: string[], hookTail = '', handoff = ''): StartReads {
  return { read: file => files[file] ?? null, entry: ENTRY_FILE, rulesDir: RULES_DIR, rules, hookTail, handoff }
}

describe('the start context of a window is the core rules plus the handoff', () => {
  it('the start context of a new window is at most 30k tokens', () => {
    const hookOutput = windowCoreHookOutput()
    const core = repoRead(CORE_FILE)!
    expect(hookOutput.startsWith(core)).toBe(true)
    const start = windowStartContext({ read: repoRead, entry: ENTRY_FILE, rulesDir: RULES_DIR, rules: readdirSync(path.join(REPO, RULES_DIR)), hookTail: hookOutput.slice(core.length), handoff: HANDOFF_AT_ITS_LIMIT })

    expect(start.loads.map(load => load.source)).toEqual(expect.arrayContaining([ENTRY_FILE, CORE_FILE, HANDOFF_SOURCE]))
    expect(start.bound).toBe(30000)
    expect(start.tokens).toBeLessThanOrEqual(WINDOW_START_BOUND)
    expect(start.within).toBe(true)
    const coreLaw = core.replace(/\s+/g, ' ')
    expect(coreLaw).toContain('The start reads only the handoff; cards on demand, by `pnpm board --json --live`')
    expect(coreLaw).not.toContain('The start reading of the cards')
  })

  it('an import line of a memory file is loaded with it, once, relative to the importing file', () => {
    const files = { 'CLAUDE.md': '# a\n@docs/B.md\n', 'docs/B.md': '@C.md\n@../CLAUDE.md\n', 'docs/C.md': 'ccc' }
    expect(windowStartContext(readsOf(files, [])).loads.map(load => load.source)).toEqual(['CLAUDE.md', path.join('docs', 'B.md'), path.join('docs', 'C.md')])
  })

  it('a rule scoped by paths is not part of the start set, an unscoped one is', () => {
    const scoped = '---\npaths:\n  - "templates/**"\n---\n# t\n'
    const files = { [path.join(RULES_DIR, 'a.md')]: '# a\n', [path.join(RULES_DIR, 'b.md')]: scoped, [path.join(RULES_DIR, 'c.txt')]: 'c' }
    expect(isUnscopedRule(scoped)).toBe(false)
    expect(windowStartContext(readsOf(files, ['b.md', 'a.md', 'c.txt'])).loads.map(load => load.source)).toEqual([path.join(RULES_DIR, 'a.md')])
  })

  it('the hook tail and the handoff count at three bytes a token, and a start over the bound is not within it', () => {
    const start = windowStartContext(readsOf({ [CORE_FILE]: 'x'.repeat(30) }, [], 'y'.repeat(31), 'z'.repeat(3)), 22)
    expect(start.loads).toEqual([{ source: CORE_FILE, tokens: 10 }, { source: HOOK_TAIL_SOURCE, tokens: 11 }, { source: HANDOFF_SOURCE, tokens: 1 }])
    expect(start).toMatchObject({ tokens: 22, within: true })
    expect(windowStartContext(readsOf({ [CORE_FILE]: 'x'.repeat(30) }, [], 'y'.repeat(31), 'z'.repeat(4)), 22)).toMatchObject({ tokens: 23, within: false })
  })
})
