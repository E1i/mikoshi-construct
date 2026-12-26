import type { DecisionRepository, StoredDecision } from '../../core/repositories/decision-repository.js'
import type { StoredEvent } from '../../core/stored-event.js'
import type { DecisionsDisk } from '../../ports/decisions-disk.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DECISION_EXPIRED, DECISION_RECORDED } from '../../core/events.js'
import { BusDecisions, DECISION_FOLDS, expireDecisions } from '../../policy/decisions/index.js'
import { decisionsAdder, decisionsSettler } from '../../policy/decisions/projection.js'
import { answersOfTheDecisions } from '../../policy/decisions/wait-folds.js'
import { decisionsDisk } from '../../ports/decisions-disk.js'

const DECISIONS = path.join(import.meta.dirname, '../../policy/decisions')
const NAMES_THE_DATABASE = /\bnode:sqlite\b|\bDatabaseSync\b/
const NETWATCH = 'netwatch'
const NOW = new Date('2026-12-25T10:00:00.000Z')
const LATER = new Date('2026-12-25T12:00:00.000Z')
const UNTIL = '2026-12-25T11:00Z'
const CARD = 3158

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function noProjections(): Parameters<DecisionRepository['reducePending']>[0] {
  return { folds: [], incremental: [] }
}

function decisionsFileInAScratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'decisions-in-memory-'))
  roots.push(root)
  return path.join(root, 'owner-decisions.md')
}

interface DecisionsInMemory {
  decisions: DecisionRepository
  events: { type: string, actor: string }[]
  cards: Map<number, string>
}

type HeldDecision = StoredDecision & { eventId: number }

function decisionsInMemory(waits: readonly string[] = []): DecisionsInMemory {
  const journal: (StoredEvent & { actor: string })[] = []
  const table = new Map<number, HeldDecision>()
  const cards = new Map<number, string>()
  let reduced = 0
  let projected = false
  const held = (): HeldDecision[] => [...table.values()].sort((a, b) => a.decisionId - b.decisionId)
  const append = (ts: string, type: string, actor: string, dedupeKey: string, payload: Record<string, unknown>): boolean => {
    if (journal.some(event => event.dedupe_key === dedupeKey))
      return false
    journal.push({ id: journal.length + 1, ts, type, actor, card_id: null, pr: null, head: null, dedupe_key: dedupeKey, payload: JSON.stringify(payload) })
    return true
  }
  const decisions: DecisionRepository = {
    netwatch: NETWATCH,
    inForce: () => held().map(({ decisionId, text, cards, source, until }) => ({ decisionId, text, cards, source, until })),
    holds: decisionId => table.has(decisionId),
    recordedAfter: (decisionId, eventId) => (table.get(decisionId)?.eventId ?? 0) > eventId,
    decidedOnTheCardAfter: (eventId, cardId) => held().some(row => row.eventId > eventId && row.cards.includes(cardId)),
    rows: () => held(),
    numbers: () => held().map(row => row.decisionId),
    importedNumbers: () => [],
    expiredNumbers: () => [],
    ofEvent: eventId => held().filter(row => row.eventId === eventId).map(row => ({ decisionId: row.decisionId, text: row.text, scope: JSON.stringify(row.cards) })),
    recordedByTheOwner: ({ before = Infinity } = {}) => journal.filter(event => event.type === DECISION_RECORDED && event.id < before),
    actorOf: eventId => journal[eventId - 1]?.actor ?? null,
    projectedBefore: () => projected,
    cardStates: cardIds => new Map(cardIds.flatMap(card => cards.has(card) ? [[card, cards.get(card)!] as const] : [])),
    cardEnded: state => state === 'merged',
    openReleases: () => [],
    closedReleases: () => [],
    waitIdsAmong: ids => waits.filter(wait => ids.includes(wait)),
    record: ({ ts, decisionId, text, cards, supersedes = [] }) => append(ts, DECISION_RECORDED, 'owner', `${DECISION_RECORDED}:${decisionId}`, { decision_id: decisionId, text, scope: cards, source: 'owner', supersedes }),
    expire: (ts, decisionId, reason) => append(ts, DECISION_EXPIRED, NETWATCH, `${DECISION_EXPIRED}:${decisionId}:${reason}`, { decision_id: decisionId, reason }),
    startProjecting: () => projected = true,
    insert: ({ cards, supersedes, ...entry }) => void table.set(entry.decisionId, { ...entry, cards: [...cards], supersedes: [...supersedes], ts: journal[entry.eventId - 1]!.ts }),
    putInForce: () => {
      throw new Error('nothing is imported here')
    },
    remove: decisionId => void table.delete(decisionId),
    reducePending: () => {
      for (const event of journal.slice(reduced))
        DECISION_FOLDS[event.type]!(decisions, event)
      reduced = journal.length
    },
  }
  return { decisions, events: journal, cards }
}

describe('the decisions are given a repository', () => {
  it('no file of the decisions imports node:sqlite', () => {
    const files = readdirSync(DECISIONS).filter(file => file.endsWith('.ts'))
    expect(files).toEqual(expect.arrayContaining(['index.ts', 'projection.ts', 'read.ts', 'wait-folds.ts']))
    expect(files.filter(file => NAMES_THE_DATABASE.test(readFileSync(path.join(DECISIONS, file), 'utf8')))).toEqual([])
  })

  it('a decision is recorded and expires through a repository that has no database behind it', () => {
    const { decisions, events } = decisionsInMemory()
    const file = decisionsFileInAScratch()
    const settleAt = (now: Date): void => decisionsSettler(decisions, decisionsDisk, file, () => now, noProjections())()
    settleAt(NOW)

    const added = decisionsAdder(decisions, decisionsDisk, file, () => NOW)(['--until', UNTIL, '[owner] the first path'])
    expect(added.code, added.lines.join('\n')).toBe(0)
    settleAt(NOW)
    expect(new BusDecisions(decisions).inForce()).toEqual([expect.objectContaining({ decisionId: 1, cards: [], written: true })])
    expect(readFileSync(file, 'utf8')).toContain(`- D-1 · 2026-12-25 ~10:00Z — [owner] the first path · until ${UNTIL} · decisions:add`)

    settleAt(LATER)
    expect(new BusDecisions(decisions).inForce()).toEqual([])
    expect(readFileSync(file, 'utf8')).not.toContain('the first path')
    expect(events.map(({ type, actor }) => [type, actor])).toEqual([[DECISION_RECORDED, 'owner'], [DECISION_EXPIRED, NETWATCH]])
  })

  it('the file is written only when its text changed, and a failed write is named and tried again on the next tick', () => {
    const { decisions } = decisionsInMemory()
    decisions.record({ ts: NOW.toISOString(), decisionId: 1, text: 'the first path', cards: [] })
    const file = '/d/owner-decisions.md'
    const files = new Map<string, string>()
    const attempts: string[] = []
    let full = true
    const disk: DecisionsDisk = {
      exists: each => files.has(each),
      read: each => files.get(each)!,
      write: (each, text) => {
        attempts.push(each)
        if (full)
          throw new Error('ENOSPC')
        files.set(each, text)
      },
      remove: each => void files.delete(each),
      lock: () => () => {},
    }
    const named = vi.spyOn(console, 'error').mockImplementation(() => {})
    const settle = decisionsSettler(decisions, disk, file, () => NOW, noProjections())
    settle()
    const lines = named.mock.calls.flat()
    named.mockRestore()
    expect(lines).toEqual([`[decisions] ${file} not rebuilt: ENOSPC; the next tick tries again`])
    expect(files.size).toBe(0)

    full = false
    settle()
    expect(files.get(file)).toContain('the first path')
    const written = attempts.length
    settle()
    expect(attempts).toHaveLength(written)
  })

  it('a decision bound to a card is deleted once that card ends', () => {
    const { decisions, cards } = decisionsInMemory()
    decisions.record({ ts: NOW.toISOString(), decisionId: 1, text: 'about the card', cards: [CARD] })
    decisions.reducePending(noProjections())
    cards.set(CARD, 'running')
    expireDecisions(decisions, NOW)
    decisions.reducePending(noProjections())
    expect(decisions.numbers()).toEqual([1])

    cards.set(CARD, 'merged')
    expireDecisions(decisions, NOW)
    decisions.reducePending(noProjections())
    expect(decisions.numbers()).toEqual([])
  })

  it('the answer of a decision names its number, its cards and the waits its words name', () => {
    const { decisions } = decisionsInMemory(['Q7'])
    decisions.record({ ts: NOW.toISOString(), decisionId: 1, text: 'Q7: the first path, Q8 stays open', cards: [CARD] })
    decisions.reducePending(noProjections())

    expect(answersOfTheDecisions(decisions, 1)).toEqual([{ answer: 'D-1', scope: `[${CARD}]`, commands: [], named: ['Q7'] }])
    expect(answersOfTheDecisions(decisions, 2)).toEqual([])
  })
})
