import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sourceOf = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const NODE = '../../core/node.ts'
const HOME = '../../core/pr/pr-live-verdict.ts'
const PR_DECLARATION = '../../../declarations/modules/pr.json'
const WORKERS = ['../../nodes/merge/merge-root.ts', '../../nodes/update/update-root.ts']
const PAIR_EXPORTS = [/export function noLiveVerdictLine\b/, /export function firstLiveVerdict\b/]
const PAIR_IMPORT = `import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr/pr-live-verdict.js'`

describe('the live-verdict pair lives in the pr module', () => {
  it('firstLiveVerdict and noLiveVerdictLine are exported by scripts/core/pr/pr-live-verdict.ts and no longer by scripts/core/node.ts', () => {
    const home = sourceOf(HOME)
    const node = sourceOf(NODE)
    for (const pairExport of PAIR_EXPORTS) {
      expect(home).toMatch(pairExport)
      expect(node).not.toMatch(pairExport)
    }
    expect(node).not.toMatch(/\b(?:firstLiveVerdict|noLiveVerdictLine)\b/)
  })

  it('the pr module declares the file', () => {
    const declaration = JSON.parse(sourceOf(PR_DECLARATION)) as { paths: string[] }
    expect(declaration.paths).toContain('scripts/core/pr/pr-live-verdict.ts')
  })

  it('pr-readings does not import the pair, so its readers stay off the bus core', () => {
    expect(sourceOf('../../core/pr/pr-readings.ts')).not.toContain('pr-live-verdict')
  })

  it.each(WORKERS)('%s imports the pair from pr-live-verdict', (worker) => {
    expect(sourceOf(worker)).toContain(PAIR_IMPORT)
  })
})
