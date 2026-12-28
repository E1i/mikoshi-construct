import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GENERATED_FILES, RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { DECLARATIONS_FOLDER, GENERATED_KIND } from '../../core/layout/generated-files.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..', '..', '..')
const HEADER = readFileSync(path.join(REPOSITORY, 'scripts', 'nodes', 'launch', 'header.md'), 'utf8')
const ONE_LINE = HEADER.replace(/\s+/g, ' ')

describe('the card-session header keeps a session off generated files', () => {
  it('tells the session never to read a generated file, even one in its touches', () => {
    expect(ONE_LINE).toContain('Never read a generated file, even one in your touches')
  })

  it('lets the session read one only when the task concerns its generator', () => {
    expect(ONE_LINE).toContain('Read one only when the task concerns its generator itself')
  })

  it('names where the generated outputs are listed, and every listed output is a row there', () => {
    const folder = `${DECLARATIONS_FOLDER}/${GENERATED_KIND}/`
    expect(ONE_LINE).toContain(`\`${folder}\``)
    const rows = readdirSync(path.join(REPOSITORY, folder)).map(file => (JSON.parse(readFileSync(path.join(REPOSITORY, folder, file), 'utf8')) as { path: string }).path)
    expect(rows.sort()).toEqual(Object.values(GENERATED_FILES).map(row => row.path).sort())
  })

  it('names the measured ratchet outside the rows without a path a foreign repository lacks', () => {
    expect(ONE_LINE).toContain('and the measured ratchet')
    expect(ONE_LINE).not.toContain(RATCHET_FILE.path)
  })

  it('sends the session to the named symbols of a large file, not the whole file', () => {
    expect(ONE_LINE).toContain('In a large file, read the symbols and sections the task names and their direct neighbours, not the whole file')
  })
})
