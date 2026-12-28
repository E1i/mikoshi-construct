import type { CardEvent } from '../../../src/card/grammar.js'
import type { CardEventWrites, HeldCardReads } from '../../intake/bus-intake.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_MOVED, CARD_PLANNED } from '../../core/events/events.js'
import { busCardEvents, busHeldCards } from '../../intake/bus-intake.js'

const SCRIPTS_DIR = path.join(import.meta.dirname, '../..')
const COMMANDS = ['cli/intake-root.ts', 'cli/import-root.ts', 'cli/mutate.ts']
const RELEASE = 'factory-0.53.0'
const CARD = 3163
const ADMISSION: CardEvent = { type: CARD_ADMITTED, cardId: CARD, ts: '2026-12-25T10:00:00.000Z', dedupeKey: `${CARD_ADMITTED}:one`, payload: { bodySha: 'body-1' } }

interface Recorded {
  actor: string | null
  type: string
  card: number | null
}

function intakeInMemory(): { intake: CardEventWrites, recorded: Recorded[], transactions: () => number } {
  const recorded: Recorded[] = []
  let transactions = 0
  return {
    recorded,
    transactions: () => transactions,
    intake: {
      append: ({ actor, type, cardId }) => recorded.push({ actor, type, card: cardId }) > 0,
      appendCard: (actor, { type, cardId }) => recorded.push({ actor, type, card: cardId }) > 0,
      hasAnAdmission: card => recorded.some(event => event.type === CARD_ADMITTED && event.card === card),
      inTransaction: (work) => {
        transactions += 1
        return work()
      },
      planOpened: release => release === RELEASE,
      planClosed: () => false,
      plannedRelease: () => null,
    },
  }
}

describe('the intake is given a repository', () => {
  it('no file of scripts/intake and none of its commands imports node:sqlite', () => {
    const files = readdirSync(path.join(SCRIPTS_DIR, 'intake'), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => path.join('intake', file))
    expect(files).toEqual(expect.arrayContaining(['intake/bus-intake.ts', 'intake/intake-ports.ts', 'intake/intake.ts', 'intake/import.ts']))
    expect([...files, ...COMMANDS].filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(SCRIPTS_DIR, file), 'utf8')))).toEqual([])
  })

  it('the import command opens its intake through the one opener and binds no write of its own', () => {
    const root = readFileSync(path.join(SCRIPTS_DIR, 'cli/import-root.ts'), 'utf8')
    expect(root).toContain('importLegacy(intakeOpenedBy(BUS_CONTRACT))')
    expect(root).not.toMatch(/\.open\(|appendEvent|inTransaction/)
  })

  it('a card is admitted through a repository that has no database behind it', () => {
    const { intake, recorded, transactions } = intakeInMemory()
    busCardEvents(intake, 's1', RELEASE)(ADMISSION)

    expect(recorded).toEqual([
      { actor: 'worker:intake:s1', type: CARD_ADMITTED, card: CARD },
      { actor: 'owner', type: CARD_PLANNED, card: CARD },
    ])
    expect(transactions()).toBe(1)
  })

  it('a move of a card the repository holds no admission of is refused and records nothing', () => {
    const { intake, recorded } = intakeInMemory()
    expect(() => busCardEvents(intake, 's1')({ ...ADMISSION, type: CARD_MOVED })).toThrow(`#${CARD} has no card.admitted in the bus`)
    expect(recorded).toEqual([])
  })

  it('the numbers in use are the cards with a state, the cards named only in events and the foreign numbers', () => {
    const reads = (foreign: number[]): HeldCardReads => ({
      cardsWithTheirLines: () => [{ id: 1, state: 'merged' }, { id: 2, state: null }] as ReturnType<HeldCardReads['cardsWithTheirLines']>,
      cardIdsInEvents: () => [1, 2, 3],
      foreignNumbers: () => new Set(foreign),
    })
    const held = busHeldCards(reads([]))
    expect([...held]).toEqual([['1', 'merged'], ['2', 'held'], ['3', 'held']])
    expect(held).not.toHaveProperty('foreign')
    expect(busHeldCards(reads([9]))).toHaveProperty('foreign', new Set([9]))
  })
})
