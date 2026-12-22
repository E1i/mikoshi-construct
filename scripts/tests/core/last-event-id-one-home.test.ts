import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import * as eventsQuery from '../../core/events-query.js'
import * as watermark from '../../core/watermark.js'

const opened: DatabaseSync[] = []

function eventsTable(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL)')
  opened.push(db)
  return db
}

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

describe('lastEventId has one home in core/events-query', () => {
  it('the watermark import is the events-query function itself', () => {
    expect(watermark.lastEventId).toBe(eventsQuery.lastEventId)
  })

  it('lastEventId of an empty events table is 0', () => {
    expect(eventsQuery.lastEventId(eventsTable())).toBe(0)
  })

  it('lastEventId is the highest id once events are written', () => {
    const db = eventsTable()
    const insert = db.prepare('INSERT INTO events (type) VALUES (?)')
    insert.run('a')
    insert.run('b')
    insert.run('c')
    expect(eventsQuery.lastEventId(db)).toBe(3)
  })
})
