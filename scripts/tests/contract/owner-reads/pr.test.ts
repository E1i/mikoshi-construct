import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { plans, releases } from '../../../core/plan/plan-readings.js'

const RELEASE = 'factory-0.47.0'
const OPEN = 'open'
const PLANNED_CARD = 2128
const UNPLANNED_CARD = 2129

const PLAN_TABLES = `
  CREATE TABLE plans (plan_id TEXT PRIMARY KEY, state TEXT NOT NULL);
  CREATE TABLE card_releases (card_id INTEGER PRIMARY KEY, release TEXT NOT NULL);
`

let db: DatabaseSync | undefined

function planTables(): DatabaseSync {
  const tables = new DatabaseSync(':memory:')
  tables.exec(PLAN_TABLES)
  return tables
}

describe('the pr domain takes the release and the plan of a card from plan', () => {
  afterEach(() => {
    db?.close()
    db = undefined
  })

  it('plan answers the release of a card and the plan it stands in', () => {
    db = planTables()
    expect(releases.ofCard(db, PLANNED_CARD)).toBeNull()
    expect(plans.ofCard(db, PLANNED_CARD)).toBeNull()
    db.prepare('INSERT INTO plans (plan_id, state) VALUES (?, ?)').run(RELEASE, OPEN)
    db.prepare('INSERT INTO card_releases (card_id, release) VALUES (?, ?)').run(PLANNED_CARD, RELEASE)
    expect(releases.ofCard(db, PLANNED_CARD)).toBe(RELEASE)
    expect(plans.ofCard(db, PLANNED_CARD)).toEqual({ plan: RELEASE, state: OPEN })
    expect(releases.ofCard(db, UNPLANNED_CARD)).toBeNull()
    expect(plans.ofCard(db, UNPLANNED_CARD)).toBeNull()
  })
})
