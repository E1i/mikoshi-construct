import type { TreePullRequestRepository, TreePullRequests } from '../../../core/repositories/tree-pull-request-repository.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Rejection } from '../../../core/events/stored-event.js'
import { treePullRequestsOf } from '../../../core/repositories/tree-pull-request-repository.js'
import { busAllowances } from '../../../nodes/launch/tree-pr-process.js'
import { busOnFakeStore, treePrBusOnFakeStore } from '../../bus/bus-fake.js'

const PROCESS = path.join(import.meta.dirname, '../../../nodes/launch/tree-pr-process.ts')
const CARD = 3154
const BUS_PATH = '/no/such/bus.db'
const ALLOWED = 'allow contract/ratchet.json a-row 1 -> 2'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function treesInMemory(repository: Partial<TreePullRequestRepository>): { trees: TreePullRequests, asked: string[] } {
  const asked: string[] = []
  const trees: TreePullRequests = {
    read: (busPath, _absent, use) => {
      asked.push(busPath)
      return use(repository as TreePullRequestRepository)
    },
    write: () => {
      throw new Error('no write is expected')
    },
  }
  return { trees, asked }
}

describe('the process that opens the pull request of a tree is given a repository', () => {
  it('the pull request of a tree is opened without importing node:sqlite or reading the environment', () => {
    const source = readFileSync(PROCESS, 'utf8')
    expect(source).not.toMatch(/['"](?:node:)?sqlite['"]/)
    expect(source).not.toMatch(/\bDatabaseSync\b/)
    expect(source).not.toMatch(/process\.env\b/)
  })

  it('the allowances of a card are read over a repository that has no database behind it', () => {
    const { trees, asked } = treesInMemory({ allowancesOf: cardId => cardId === CARD ? [ALLOWED] : [] })
    const allowances = busAllowances(trees, BUS_PATH)
    expect([allowances(CARD), allowances(CARD + 1)]).toEqual([[ALLOWED], []])
    expect(asked).toEqual([BUS_PATH, BUS_PATH])
  })

  it('the connection is closed after each use, also after one that throws, and a missing bus file is not opened', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tree-pull-requests-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    busOnFakeStore(DatabaseSync, Rejection).openBus(busPath).close()
    const opened: DatabaseSync[] = []
    const noted = (open: (file: string) => DatabaseSync) => (file: string): DatabaseSync => {
      const db = open(file)
      opened.push(db)
      return db
    }
    const bus = treePrBusOnFakeStore(DatabaseSync, Rejection)
    const trees = treePullRequestsOf({ ...bus, open: noted(bus.open), openReadOnly: noted(bus.openReadOnly) })
    const broken = (): never => {
      throw new Error('broken use')
    }

    expect(trees.read(path.join(root, 'absent.db'), 'absent', () => 'read')).toBe('absent')
    expect(opened).toEqual([])
    expect([trees.read(busPath, 'absent', () => 'read'), trees.write(busPath, () => 'written')]).toEqual(['read', 'written'])
    expect(() => trees.read(busPath, null, broken)).toThrow('broken use')
    expect(() => trees.write(busPath, broken)).toThrow('broken use')
    expect(opened.map(db => db.isOpen)).toEqual([false, false, false, false])
  })
})
