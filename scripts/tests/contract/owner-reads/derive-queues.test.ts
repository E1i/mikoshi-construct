import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { mainsSinceLastMechanics } from '../../../core/pr/pr-readings.js'

const TABLES = `
  CREATE TABLE mains (sha TEXT PRIMARY KEY, touches_mechanics INTEGER NOT NULL, event_id INTEGER NOT NULL);
`

let db: DatabaseSync | undefined

function tables(): DatabaseSync {
  const opened = new DatabaseSync(':memory:')
  opened.exec(TABLES)
  return opened
}

describe('derive-queues takes the mains from pr', () => {
  afterEach(() => {
    db?.close()
    db = undefined
  })

  it('pr answers the shas of the mains since the last mechanics main', () => {
    db = tables()
    expect(mainsSinceLastMechanics(db)).toBeNull()
    db.exec(`INSERT INTO mains (sha, touches_mechanics, event_id) VALUES ('m1', 1, 1), ('a2', 0, 2), ('m3', 1, 3), ('a4', 0, 4)`)
    expect(mainsSinceLastMechanics(db)).toEqual({ mechanics: 'm3', shas: new Set(['m3', 'a4']) })
  })
})
