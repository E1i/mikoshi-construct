import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(import.meta.dirname, '../../..')
const LAB = 'scripts/construct/browser-lab.mjs'
const TEMPLATE_TWIN = 'templates/ai/claude/scripts/construct/browser-lab.mjs'
const LINE_LIMIT = 800

function textOf(file: string): string {
  return readFileSync(path.join(REPO, file), 'utf8')
}

describe('the browser lab stays one file under the lines limit', () => {
  it('scripts/construct/browser-lab.mjs is at most 800 lines', () => {
    expect(textOf(LAB).trimEnd().split('\n').length).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('is identical to its template twin', () => {
    expect(textOf(TEMPLATE_TWIN)).toBe(textOf(LAB))
  })
})
