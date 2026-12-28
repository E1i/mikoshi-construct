import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { knownWriteSites, projectionWriteSites, repositorySources, sortedSites, staleSites, unrecordedSites } from '../../core/projection-writes.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

function withExtra(file: string, text: string): Map<string, string> {
  const sources = repositorySources(REPO_ROOT)
  sources.set(file, `${sources.get(file) ?? ''}\n${text}\n`)
  return sources
}

const SAMPLE_FOLDS = `
import type { Fold } from './stored.js'
function foldNoted(db, event) {
  db.prepare('UPDATE tasks SET state = ? WHERE task_key = ?').run('x', event.id)
}
export const NOTE_FOLDS: Record<string, Fold> = { ['note.made']: foldNoted }
`

describe('the projection tables are written by the reducer, and every other write site is recorded', () => {
  const found = projectionWriteSites(repositorySources(REPO_ROOT))
  const known = knownWriteSites(REPO_ROOT)

  it('the write sites outside the reducer are exactly the recorded baseline', () => {
    expect(unrecordedSites(found, known)).toEqual([])
    expect(staleSites(found, known)).toEqual([])
    expect(known).toEqual(sortedSites(known))
  })

  it('roles, tasks, chains and cards stand in no write site outside the reducer', () => {
    const reducerOnly = new Set(['roles', 'tasks', 'chains', 'cards'])
    expect(found.filter(site => reducerOnly.has(site.table))).toEqual([])
    expect(known.filter(site => reducerOnly.has(site.table))).toEqual([])
  })

  it('a new chains or cards write outside the reducer fails', () => {
    const chained = projectionWriteSites(withExtra('scripts/core/session/chain.ts', `export function sneakChain(db, event) {\n  CHAIN_FOLDS[event.type](db, event)\n}`))
    expect(unrecordedSites(chained, known)).toEqual([
      { file: 'scripts/core/session/chain.ts', unit: 'sneakChain', table: 'chains', operation: 'delete' },
      { file: 'scripts/core/session/chain.ts', unit: 'sneakChain', table: 'chains', operation: 'insert' },
    ])

    const carded = projectionWriteSites(withExtra('scripts/core/lease.ts', `import { CARD_FOLDS } from './card/card-automaton.js'\nexport function sneakCard(db, event) {\n  CARD_FOLDS[event.type](db, event)\n}`))
    expect(unrecordedSites(carded, known)).toEqual([{ file: 'scripts/core/lease.ts', unit: 'sneakCard', table: 'cards', operation: 'insert' }])
  })

  it('a new write into a projection table outside the reducer fails, even in a file that holds folds', () => {
    const raw = projectionWriteSites(withExtra('scripts/core/queue.ts', `export function sneak(db) {\n  db.prepare('UPDATE tasks SET state = ? WHERE task_key = ?').run('queued', 'k')\n}`))
    expect(unrecordedSites(raw, known)).toEqual([{ file: 'scripts/core/queue.ts', unit: 'sneak', table: 'tasks', operation: 'update' }])

    const folded = projectionWriteSites(withExtra('scripts/core/queue.ts', `export function sneakFold(db, event) {\n  TASKS_FOLDS[event.type](db, event)\n}`))
    expect(unrecordedSites(folded, known)).toEqual([
      { file: 'scripts/core/queue.ts', unit: 'sneakFold', table: 'tasks', operation: 'insert' },
      { file: 'scripts/core/queue.ts', unit: 'sneakFold', table: 'tasks', operation: 'update' },
    ])
  })

  it('a write inside a fold, and in what a fold calls, belongs to the reducer and is no site', () => {
    const sources = new Map([['scripts/bus/note.ts', SAMPLE_FOLDS]])
    expect(projectionWriteSites(sources)).toEqual([])
    sources.set('scripts/bus/note-writer.ts', `import { NOTE_FOLDS } from './note.js'\nexport function noted(db, event) {\n  NOTE_FOLDS['note.made'](db, event)\n}`)
    expect(projectionWriteSites(sources)).toEqual([{ file: 'scripts/bus/note-writer.ts', unit: 'noted', table: 'tasks', operation: 'update' }])
  })

  it('a recorded site that no longer exists fails, so the list only shrinks', () => {
    const gone = { file: 'scripts/nodes/restart/role.ts', unit: 'folded', table: 'roles', operation: 'update' } as const
    expect(staleSites(found, [...known, gone])).toEqual([gone])
  })
})
