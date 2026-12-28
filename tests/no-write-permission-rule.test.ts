import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_GRANTS } from '../scripts/ports/card-grants.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const WRITE_RULE = /^Write\(/

type RuleLists = Record<string, unknown>

function rulesOf(relative: string): string[] {
  const settings = JSON.parse(readFileSync(path.join(REPO_ROOT, relative), 'utf8')) as { permissions?: RuleLists }
  return Object.values(settings.permissions ?? {}).flatMap(list => Array.isArray(list) ? list.filter((rule): rule is string => typeof rule === 'string') : [])
}

describe('no Write(...) permission rule, which Claude Code refuses to start a session on', () => {
  it.each(['templates/ai/claude/_claude/settings.json', '.claude/settings.json'])('%s carries no Write rule in any permission list', (relative) => {
    expect(rulesOf(relative).filter(rule => WRITE_RULE.test(rule))).toEqual([])
  })

  it('the template keeps Edit(/**) allowed and the settings and eddies files on ask', () => {
    expect(rulesOf('templates/ai/claude/_claude/settings.json')).toEqual(expect.arrayContaining(['Edit(/**)', 'Edit(/.claude/settings*.json)', 'Edit(/.claude/eddies.json)']))
  })

  it('no card grant gives a card session a Write rule, and each Edit rule stays', () => {
    const allowed = CARD_GRANTS.flatMap(grant => grant.allow)
    expect(allowed.filter(rule => WRITE_RULE.test(rule))).toEqual([])
    expect(allowed.some(rule => rule.startsWith('Edit('))).toBe(true)
  })
})
