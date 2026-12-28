import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPOSITORY = path.resolve(import.meta.dirname, '..')
const PRODUCT = 'src'
const DRIVER = 'node:sqlite'

function sourcesOf(directory: string): string[] {
  return readdirSync(path.join(REPOSITORY, directory), { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts'))
    .map(file => path.posix.join(directory, file.split(path.sep).join('/')))
}

function namesTheDriver(text: string): boolean {
  return text.includes(DRIVER)
}

describe('the product names no database driver', () => {
  it('a value import, a type import and an inline type of node:sqlite are all seen', () => {
    for (const text of [`import { DatabaseSync } from 'node:sqlite'`, `import type { DatabaseSync } from "node:sqlite"`, `type Db = import('node:sqlite').DatabaseSync`])
      expect(namesTheDriver(text)).toBe(true)
    expect(namesTheDriver(`import { existsSync } from 'node:fs'`)).toBe(false)
  })

  it('no file of src imports node:sqlite', () => {
    const sources = sourcesOf(PRODUCT)
    expect(sources).toContain('src/commands/cost/bus.ts')
    expect(sources.filter(file => namesTheDriver(readFileSync(path.join(REPOSITORY, file), 'utf8')))).toEqual([])
  })
})
