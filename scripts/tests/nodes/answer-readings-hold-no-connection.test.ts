import type { CardBusEvent, CardBusTask } from '../../core/card/card-reads.js'
import type { EventType } from '../../core/events/events.js'
import type { PrRow } from '../../core/pr/pr-readings.js'
import type { AnswerCandidate, AnswerRepository, AnswerSlice, AnswerSlices, AnswerTask, Continuing } from '../../core/repositories/answer-repository.js'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ANSWERED, CARD_STOPPED, QUESTION_AGENT } from '../../core/events/events.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/answer')
const FINDS_A_QUESTION = ['answer-candidates.ts', 'answer-source.ts', 'duties/source.ts']
const TS = '2026-12-24T10:00:00.000Z'
const [ASKED, REVIEWED, STRANDED, IN_A_WINDOW] = [1, 2, 3, 4]
const [PR, WINDOW, DECISION] = [40, 'window', 12]
const HEAD = 'a'.repeat(40)

function event(id: number, type: EventType, cardId: number, data: Record<string, unknown>): CardBusEvent {
  return { id, ts: TS, type, actor: 'worker:launch:s1', card_id: cardId, pr: null, head: null, dedupe_key: `${type}:${cardId}`, payload: JSON.stringify(data), legacy: 0, data } as unknown as CardBusEvent
}

const STOP = event(5, CARD_STOPPED, ASKED, { reason: QUESTION_AGENT, detail: 'which of the two?' })
const ANSWERED = [STRANDED, IN_A_WINDOW].map((card, at) => event(6 + at, CARD_ANSWERED, card, { session: 's1', from: null, to: HEAD }))

function slicesOver(rows: readonly CardBusEvent[]): AnswerSlices {
  return {
    where: ({ card, from = 0 }) => slicesOver(rows.filter(row => (card === undefined || row.card_id === card) && row.id >= from)),
    slice: (type, _fields, take = 'all') => {
      const found = rows.filter(row => row.type === type).map(row => ({ id: row.id, pr: row.pr, head: row.head, fields: row.data }) as AnswerSlice<never>)
      return take === 'last' ? found.slice(-1) : found
    },
  }
}

const SQL: AnswerParts['bus'] = {
  eventsWhere: (alias, _columns, condition) => `SELECT 1 FROM events AS ${alias} WHERE ${condition}`,
  latestEventIdWhere: (alias, condition) => `(SELECT max(id) FROM events AS ${alias} WHERE ${condition})`,
  anOpenQuestion: answered => answered('stop'),
  cardBodyShaOf: card => `sha(${card})`,
  latestTurnOf: card => `turn(${card})`,
  answerCardBodyOf: ({ card_body: body }) => typeof body === 'string' ? body : undefined,
  keyOf: task => `answer:${task.cardId}:${task.pr ?? '-'}:${task.head ?? '-'}`,
  aRerunDue: 'rerun_due(pr)',
  heldByADependency: 'held(card_id)',
  launchStopKey: 'launch-stop',
  mergeRefused: 'refused',
}

const PARTS = { bus: SQL, answered: stop => `answered(${stop})`, windowWho: WINDOW } satisfies Omit<AnswerParts, 'answers'>

function answersInMemory(over: Partial<AnswerRepository> = {}): AnswerRepository {
  const cards = {
    linkedPrs: () => new Map(),
    cardBodyLanes: () => [],
    downgradeWaitOpenOn: () => false,
    openOwnerWaits: () => [],
  } as unknown as ReturnType<AnswerRepository['cards']>
  const holds = {
    mergedCards: () => [],
    allTasks: () => [],
    lastPer: () => ANSWERED,
    cardsWithAState: () => new Map(ANSWERED.map(row => [row.card_id, 'answered'])),
    cardsAmong: (among: readonly number[]) => new Map(among.map(card => [card, { state: 'answered', pr: null }])),
  } as unknown as ReturnType<AnswerRepository['nobodyHolds']>
  return {
    cards: () => cards,
    nobodyHolds: () => holds,
    journal: () => ({ events: () => [], lastPer: () => [STOP] }),
    slices: () => slicesOver(ANSWERED),
    mergedCards: () => [],
    answerTasks: () => [],
    bodyShaOf: card => `body-${card}`,
    pullRequestOf: () => null,
    unmergedDependenciesOf: () => [],
    dependencyUpdateDueOn: () => false,
    shiftCardBodyOf: (card, windowWho) => card === IN_A_WINDOW && windowWho === WINDOW ? null : { card_body: `body-${card}` },
    candidatesOf: query => query.includes(`verdict_on_head = 'changes' AND`) ? [{ pr: PR, card_id: REVIEWED, head: HEAD }] : [],
    openAnswers: (_ts, rows: AnswerCandidate[]) => rows.map((row): AnswerTask => ({ queue: 'answer', cardId: row.card_id, ...(row.pr === null ? {} : { pr: row.pr }), ...(row.head === null ? {} : { head: row.head }), ...(row.stop == null ? {} : { stop: row.stop }) })),
    decisionsAt: () => [],
    outOfRounds: () => true,
    mergeDecided: () => null,
    continued: planned => [...planned],
    ...over,
  } as AnswerRepository
}

function candidatesOver(answers: AnswerRepository): AnswerTask[] {
  return answerCandidates(answers, TS, { ...PARTS, answers: () => answers })
}

describe('the readings that find a question to answer are given a repository', () => {
  it('no file that finds a question to answer imports node:sqlite', () => {
    expect(FINDS_A_QUESTION.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))).toEqual([])
  })

  it('the answer candidates are derived over a repository that has no database behind it', () => {
    expect(candidatesOver(answersInMemory())).toEqual([
      { queue: 'answer', cardId: ASKED, stop: STOP.id },
      { queue: 'answer', cardId: REVIEWED, pr: PR, head: HEAD },
      { queue: 'answer', cardId: STRANDED, head: HEAD },
    ])
  })

  it('a card whose answer is leased gets no second answer, and the leased one is still named', () => {
    const leased = (taskKey: string, state = 'leased'): Partial<AnswerRepository> => ({ answerTasks: () => [{ card_id: REVIEWED, state, task_key: taskKey } as CardBusTask] })
    const reviewed = (over: Partial<AnswerRepository>): number => candidatesOver(answersInMemory(over)).filter(task => task.cardId === REVIEWED).length
    expect(reviewed(leased('answer:2:40:another-head'))).toBe(0)
    expect(reviewed(leased(`answer:${REVIEWED}:${PR}:${HEAD}`))).toBe(1)
    expect(reviewed(leased('answer:2:40:another-head', 'queued'))).toBe(1)
  })

  it('a pull request held by an unmerged dependency or a due update asks no question', () => {
    const open: Partial<AnswerRepository> = {
      cards: () => ({ ...answersInMemory().cards(), linkedPrs: () => new Map([[ASKED, PR]]) }),
      pullRequestOf: () => ({ pr: PR, card_id: ASKED, head: HEAD, state: 'open' }) as PrRow,
    }
    const asked = (over: Partial<AnswerRepository>): number => candidatesOver(answersInMemory({ ...open, ...over })).filter(task => task.cardId === ASKED).length
    expect(asked({})).toBe(1)
    expect(asked({ unmergedDependenciesOf: () => [REVIEWED] })).toBe(0)
    expect(asked({ dependencyUpdateDueOn: () => true })).toBe(0)
  })

  it('a card is past the limit when its rounds are out and no merge is decided', () => {
    const limitOf = (over: Partial<AnswerRepository>): boolean => {
      let how: Continuing | undefined
      candidatesOver(answersInMemory({ continued: (planned, continuing) => {
        how = continuing
        return [...planned]
      }, ...over }))
      return how!.pastTheLimit(PR, HEAD)
    }
    expect(limitOf({})).toBe(true)
    expect(limitOf({ outOfRounds: () => false })).toBe(false)
    expect(limitOf({ mergeDecided: () => DECISION })).toBe(false)
  })
})
