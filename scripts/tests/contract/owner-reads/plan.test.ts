import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>

const CARD_CHAIN = 'scripts/cli/card-chain.ts'
const RELATIVE_IMPORT = /from '(\.[^']+)'/g

describe('the plan domain takes the pull requests of a card from its caller', () => {
  it('card-chain takes the pull requests of the card from its caller and imports no file of pr', () => {
    const source = readFileSync(path.join(REPO_ROOT, CARD_CHAIN), 'utf8')
    const imported = [...source.matchAll(RELATIVE_IMPORT)].map(([, specifier]) => path.posix.join(path.posix.dirname(CARD_CHAIN), specifier!).replace(/\.js$/, '.ts'))
    expect(source).toMatch(/export function cardChain\([^)]*\bprs: readonly number\[\]/)
    expect(imported.filter(file => MODULE_FILES.pr!.includes(file))).toEqual([])
  })
})
