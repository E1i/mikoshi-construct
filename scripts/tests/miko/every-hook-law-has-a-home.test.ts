import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOOK_LAWS, MOVES_WITH_NO_REQUEST, SETTINGS_LAWS, toldInThePrompt } from '../../window/window-laws.js'
import { REQUEST_KINDS } from '../../window/window-requests.js'

const SETTINGS = path.join(import.meta.dirname, '../../../.claude/settings.json')
const HOOK_COMMAND = /\.claude\/hooks\/([\w-]+)\.mjs"?(?: ([\w-]+))?$/

interface HookGroup { hooks: { command: string }[] }

function hooksOfTheSettings(): string[] {
  const { hooks } = JSON.parse(readFileSync(SETTINGS, 'utf8')) as { hooks: Record<string, HookGroup[]> }
  return Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap(group => group.hooks.map(({ command }) => {
    const [, script, word] = HOOK_COMMAND.exec(command) ?? []
    return `${event} ${script === undefined ? command : [script, word].filter(part => part !== undefined).join(' ')}`
  })))
}

function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort()
}

describe('the laws of the hooks and their homes', () => {
  it('every hook command of the settings has a row, and every row has its hook', () => {
    expect(sorted(HOOK_LAWS.flatMap(({ hook, events }) => events.map(event => `${event} ${hook}`)))).toEqual(sorted(hooksOfTheSettings()))
  })

  it('every row names a home and how it holds the law, so a law of Claude alone names its reason', () => {
    for (const { law, homes } of [...HOOK_LAWS, ...SETTINGS_LAWS]) {
      expect(homes.length, law).toBeGreaterThan(0)
      for (const { home, how } of homes)
        expect(how.trim().length, `${law}: ${home}`).toBeGreaterThan(10)
    }
  })

  it('the only laws no other client holds in any part are the beat of a card and two settings of the interactive window', () => {
    const claudeAlone = [...HOOK_LAWS, ...SETTINGS_LAWS].filter(({ homes }) => homes.every(({ home }) => home === 'claude-only')).map(({ law }) => law)
    expect(claudeAlone).toEqual([HOOK_LAWS.find(({ hook }) => hook === 'heartbeat')!.law, 'autoCompactWindow', 'the status line'])
    expect(HOOK_LAWS.filter(({ gap }) => gap !== undefined).map(({ hook }) => hook)).toEqual(['heartbeat'])
  })

  it('the prompt tells every law whose home is the text, and the logins stay closed by the fence', () => {
    expect(toldInThePrompt().join('\n')).toMatch(/prints the environment[\s\S]*database of the bus by hand[\s\S]*approve no run/)
    expect(SETTINGS_LAWS.flatMap(({ homes }) => homes).find(({ home }) => home === 'fence')!.how).toMatch(/Keychains.*\.config\/gh.*\.config\/git.*\.gitconfig/)
  })

  it('a move named as a gap has no request kind that serves it', () => {
    expect(MOVES_WITH_NO_REQUEST).toHaveLength(5)
    expect(REQUEST_KINDS.filter(kind => /push|pull|check|log|artifact|run\.read|pr\.open|pr\.read/.test(kind))).toEqual([])
    expect(REQUEST_KINDS).toEqual(expect.arrayContaining(['allow-merge', 'close-pr', 'reopen-pr', 'pr.body', 'ci.rerun']))
  })
})
