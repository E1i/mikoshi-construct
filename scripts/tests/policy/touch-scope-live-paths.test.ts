import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FACTORY_MANIFEST, OWNER_MERGES } from '../../policy/touch-scope.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../../..')
const CODE_SPAN = /`([^`\s]+)`/g
const WILDCARD = /[*{]/

function namedPaths(text: string): string[] {
  return [...new Set([...text.matchAll(CODE_SPAN)].map(match => match[1]!).filter(span => span.includes('/')))]
}

function staticRoot(named: string): string {
  const wildcard = named.search(WILDCARD)
  return wildcard === -1 ? named : named.slice(0, named.lastIndexOf('/', wildcard) + 1)
}

function live(named: string): boolean {
  return FACTORY_MANIFEST.includes(named) || existsSync(path.join(REPOSITORY, staticRoot(named)))
}

describe('the owner-merges file touch-scope protects names only live paths', () => {
  it('every path touch-scope protects exists in the repository', () => {
    const named = namedPaths(readFileSync(path.join(REPOSITORY, OWNER_MERGES), 'utf8'))
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter(each => !live(each))).toEqual([])
  })

  it('a path that exists neither in the repository nor in the factory manifest is not live', () => {
    expect(live('scripts/ghosts/approval.ts')).toBe(false)
    expect(live('scripts/shredder/{reader,authority,glob}.ts')).toBe(false)
    expect(live(FACTORY_MANIFEST.at(-1)!)).toBe(true)
    expect(live('.claude/settings*.json')).toBe(true)
  })
})
