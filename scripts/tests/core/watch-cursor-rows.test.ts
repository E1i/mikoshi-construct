import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { lockIsTaken, WatchCursorRows } from '../../core/repositories/watch-cursor-rows.js'

const FIRST = { offset: 10, busId: 3 }
const LATER = { offset: 25, busId: 8 }
const opened: WatchCursorRows[] = []
let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'watch-cursor-rows-'))
})

afterEach(() => {
  for (const rows of opened.splice(0))
    rows.close()
  rmSync(root, { recursive: true, force: true })
})

function rowsOfTheStore(): WatchCursorRows {
  const rows = WatchCursorRows.open(file => new DatabaseSync(file), path.join(root, 'cursor.db'))
  opened.push(rows)
  return rows
}

function errorOf(work: () => void): unknown {
  try {
    work()
    return undefined
  }
  catch (error) {
    return error
  }
}

it('an empty store holds no cursor, and a committed cursor is read back by the next connection', () => {
  const rows = rowsOfTheStore()
  rows.takeLock(0)
  rows.createTable()
  expect(rows.stored()).toBeUndefined()
  rows.insert(FIRST)
  rows.commit()
  rows.write(LATER)
  rows.commit()
  opened.splice(0)
  rows.close()

  const next = rowsOfTheStore()
  next.takeLock(0)
  expect(next.stored()).toEqual(LATER)
})

it('a cursor written without a commit is not kept', () => {
  const rows = rowsOfTheStore()
  rows.takeLock(0)
  rows.createTable()
  rows.insert(FIRST)
  rows.commit()
  rows.write(LATER)
  opened.splice(0)
  rows.close()

  expect(rowsOfTheStore().stored()).toEqual(FIRST)
})

it('a second connection finds the lock taken, and another error is not taken for that', () => {
  rowsOfTheStore().takeLock(0)

  expect(lockIsTaken(errorOf(() => rowsOfTheStore().takeLock(0)))).toBe(true)
  expect(lockIsTaken(errorOf(() => rowsOfTheStore().insert(FIRST)))).toBe(false)
})
