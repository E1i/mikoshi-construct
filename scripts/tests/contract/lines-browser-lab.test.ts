import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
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

interface ParsedOptions {
  wait?: string
  page?: string
  evaluate?: string
  evidence?: string
}

interface BrowserLabArguments {
  parseArguments: (argv: string[], env?: Record<string, string>) => ParsedOptions
  UsageError: new () => Error
}

const { parseArguments, UsageError } = await import(pathToFileURL(path.join(REPO, LAB)).href) as BrowserLabArguments

describe('the option table of the browser lab sets each value on its own key', () => {
  it('--wait sets wait and leaves page unset', () => {
    const options = parseArguments(['page', 'http://x', '--wait', 'sel'], {})
    expect(options.wait).toBe('sel')
    expect(options.page).toBeUndefined()
  })

  it('--eval sets evaluate', () => {
    expect(parseArguments(['page', 'http://x', '--eval', 'x'], {}).evaluate).toBe('x')
  })

  it('--evidence sets evidence on hands', () => {
    expect(parseArguments(['hands', '--profile', 'p', '--evidence', 'dir', '--', 'open'], {}).evidence).toBe('dir')
  })

  it('--evidence on a command other than hands is refused', () => {
    expect(() => parseArguments(['page', 'http://x', '--evidence', 'dir'], {})).toThrow(UsageError)
    expect(() => parseArguments(['page', 'http://x', '--evidence', 'dir'], {})).toThrow('--evidence belongs to hands')
  })
})
