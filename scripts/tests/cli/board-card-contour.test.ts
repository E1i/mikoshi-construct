import type { BusCard, BusFacts } from '../../../src/commands/board/bus.js'
import type { BoardPage, CardDetail } from '../../cli/board-page.js'
import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { boardData, renderBoard } from '../../cli/board-page.js'
import { cardContour, contourOfFile } from '../../cli/board-page/card-contour.js'
import { readDeclarations } from '../../core/layout/declarations.js'
import { GENERATED_FILES, GENERATED_PATHS } from '../../core/layout/generated-files.js'

const AT = '2026-12-24T10:00:00.000Z'
const CARD = 7001
const MILESTONE = 'factory-later'

function declared(module: string, paths: string[], exclude: string[] = []): ModuleDeclaration {
  return { module, layer: 'any', paths, exclude, shared: [] }
}

const MODULES = [
  declared('board', ['scripts/cli/board-page.ts', 'scripts/cli/board-page/']),
  declared('cli', ['scripts/cli/'], ['scripts/cli/left-out.ts']),
  declared('docs', ['docs/']),
  declared('ui', ['src/ui/']),
]

function pageOf(touches: string[], creates: string[], modules?: readonly ModuleDeclaration[]): BoardPage {
  const card: BusCard = { id: CARD, state: null, stage: 'planned', lane: null, line: `#${CARD} some-card [implement/${MILESTONE}/S/cheap/auto] · depends — · blocks —`, since: AT, body: true, closed: false, closedAt: null }
  const facts: BusFacts = { at: AT, goal: null, waits: [], pulse: null, slots: [], cards: [card], services: [], matrices: [], failure: null, reviewQueue: 0, laneHeads: [] }
  const detail = { contract: { touches, creates, milestone: MILESTONE, witnesses: [], witnessFields: [], unclear: [], runs: [], masks: [], prose: '' } as unknown as CardDetail['contract'], chain: null, pr: null, witnessTable: null, runs: null }
  return {
    version: '0.0.0',
    machine: { load: 0, cores: 1 },
    liveness: 'live',
    modelVersion: null,
    facts,
    windowGauges: null,
    limits: { contextLimit: null, cardContextLine: null, sessionSpend: null, agentSpend: null, warnRatio: null, modelWindows: new Map() },
    details: new Map([[CARD, detail]]),
    ...modules === undefined ? {} : { modules },
    decisions: { stale: null, rows: [], at: 0 },
    handoff: { file: 'miko.md', text: null },
    repository: null,
    tickMs: null,
    warnings: [],
  }
}

function contourCellOf(page: BoardPage): string {
  return /<td data-col="contour"[\s\S]*?<\/td>/.exec(boardData(page).slots.rows)![0]
}

describe('the contour of a card', () => {
  it('the contour is the module with most files and counts no test, generated file or changeset', () => {
    const uncounted = [
      'scripts/tests/cli/one.test.ts',
      'scripts/tests/cli/**',
      'tests/ui/two.test.ts',
      'layer:board',
      '.changeset/**',
      '.changeset/some-card.md',
      GENERATED_FILES['ui-version'].path,
      ...GENERATED_PATHS,
      'contract/factory/**',
      'contract/ratchet.json',
    ]
    expect(cardContour(['docs/cli.md', 'scripts/cli/board-page.ts', ...uncounted], ['scripts/cli/board-page/table-view.js', 'src/ui/lore/shared.ts'], MODULES)).toEqual({ contour: 'board', others: ['docs', 'ui'] })
    expect(cardContour(uncounted, uncounted, [declared('all', ['contract/', 'scripts/', 'tests/', '.changeset/'])])).toEqual({ contour: 'unknown', others: [] })
  })

  it('a path named in touches and creates counts once, and a folder counts as one file of the module that holds it', () => {
    expect(cardContour(['docs/a.md', 'src/ui/a.ts'], ['docs/a.md', 'src/ui/b.ts'], MODULES)).toEqual({ contour: 'ui', others: ['docs'] })
    expect(cardContour(['scripts/cli/board-page/**', 'docs/a.md', 'docs/b.md'], [], MODULES)).toEqual({ contour: 'docs', others: ['board'] })
  })

  it('a tie goes to the first module by name, and a file with no module is not counted', () => {
    expect(cardContour(['src/ui/a.ts', 'docs/a.md'], [], MODULES)).toEqual({ contour: 'docs', others: ['ui'] })
    expect(cardContour(['lost/a.ts', 'lost/b.ts', 'src/ui/a.ts'], [], MODULES)).toEqual({ contour: 'ui', others: [] })
  })

  it('a file belongs to the module that names it most narrowly, and an excluded or unnamed file to none', () => {
    expect(['scripts/cli/board-page/style.css', 'scripts/cli/board-page/**', 'scripts/cli/other.ts', 'scripts/cli/left-out.ts', 'README.md'].map(file => contourOfFile(file, MODULES))).toEqual(['board', 'board', 'cli', null, null])
  })

  it('without a module map the contour is the folder with most files, and without files it is unknown', () => {
    const touches = ['src/api/a.ts', 'src/api/**', 'src/web/a.ts', 'package.json', 'tests/a.test.ts']
    expect(cardContour(touches, ['src/web/b.ts', 'src/web/c.ts'], [])).toEqual({ contour: 'src/web', others: ['src/api', '.'] })
    expect(cardContour(['lost/a.ts'], [], MODULES)).toEqual({ contour: 'lost', others: [] })
    expect(cardContour([], [], [])).toEqual({ contour: 'unknown', others: [] })
    expect(cardContour([], [], MODULES)).toEqual({ contour: 'unknown', others: [] })
    const bare = mkdtempSync(path.join(tmpdir(), 'board-contour-'))
    try {
      expect(readDeclarations(bare).modules).toEqual([])
    }
    finally {
      rmSync(bare, { recursive: true, force: true })
    }
    expect(contourCellOf(pageOf(['src/api/a.ts'], []))).toContain('data-value="src/api"')
  })

  it('the row shows the contour and the card window still shows the milestone', () => {
    const page = pageOf(['scripts/cli/board-page.ts', 'scripts/cli/board-page/a.ts', 'src/ui/a.ts'], ['docs/a.md'], MODULES)
    expect(contourCellOf(page)).toBe('<td data-col="contour" data-value="board" title="docs, ui"><button type="button" class="contour" data-keep="board" aria-pressed="false">board</button> <span class="more">+2</span></td>')
    expect(contourCellOf(pageOf(['docs/a.md'], [], MODULES))).toBe('<td data-col="contour" data-value="docs"><button type="button" class="contour" data-keep="docs" aria-pressed="false">docs</button></td>')
    const { rows } = boardData(page).slots
    expect(rows).not.toContain(MILESTONE)
    expect([...rows.matchAll(/<td data-col="([^"]*)"/g)].map(match => match[1])).toEqual(['card', 'slug', 'kind', 'contour', 'size', 'path', 'gate', 'depends', 'blocks', 'state'])
    const cardWindow = renderBoard(page).split(`id="dialog-card-${CARD}"`)[1]!
    expect(cardWindow).toMatch(new RegExp(`milestone</span><span class="pf-v">${MILESTONE}<`))
  })
})
