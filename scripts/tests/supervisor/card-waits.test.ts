import type { CardBusEvent } from '../../core/card-reads.js'
import type { WaitRows } from '../../core/card-wait-rows.js'
import type { StoredEvent } from '../../core/stored-event.js'
import type { CardWaitParts, OwnerWaitParts } from '../../supervisor/card-waits.js'
import { describe, expect, it, vi } from 'vitest'
import { AMEND_SOURCE } from '../../core/card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_MOVED, CARD_WAITING, DECISION_RECORDED, DECISIONS_CUT_OVER, DECISIONS_IMPORTED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, REJECTED, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ADMIT_COMMAND } from '../../core/owner-commands.js'
import { CLOSED_WAIT, OPEN_WAIT } from '../../core/stored-event.js'
import { CARD_WAIT_FOLDS, closeTheWaitsOfAClosedPr, closeWaitsOfAnEndedCardOn, closeWaitsOfEndedCardsOn, closeWaitsOpenedBeforeTheEndOn, OWNER_WAIT_FOLDS } from '../../supervisor/card-waits.js'

const TS = '2026-12-24T10:00:00.000Z'
const CARD = 7
const PR = 70
const EVENT = 20
const DEFAULT_COMMAND = 'the default command'

function event(type: string, payload: Record<string, unknown> = {}, row: Partial<StoredEvent> = {}): StoredEvent {
  return { id: EVENT, ts: TS, type, card_id: CARD, pr: null, head: null, dedupe_key: `${type}:${EVENT}`, payload: JSON.stringify(payload), ...row }
}

function rowsInMemory(states: Readonly<Record<string, string>> = {}, standing: ReturnType<WaitRows['standingBeside']> = null) {
  return {
    standingBeside: vi.fn<WaitRows['standingBeside']>(() => standing),
    open: vi.fn<WaitRows['open']>(),
    stateOf: vi.fn<WaitRows['stateOf']>(id => states[id] ?? null),
    openNow: vi.fn<WaitRows['openNow']>(() => []),
    close: vi.fn<WaitRows['close']>(),
    closeAnswered: vi.fn<WaitRows['closeAnswered']>(),
    closeOnPrsOfTheDroppedCard: vi.fn<WaitRows['closeOnPrsOfTheDroppedCard']>(),
    closeNamedBefore: vi.fn<WaitRows['closeNamedBefore']>(),
    closeCommandsBefore: vi.fn<WaitRows['closeCommandsBefore']>(),
    closeDecisionsBefore: vi.fn<WaitRows['closeDecisionsBefore']>(),
    closeMergesOfPr: vi.fn<WaitRows['closeMergesOfPr']>(),
  }
}

function ownerParts(waits = rowsInMemory(), journal: readonly Partial<CardBusEvent>[] = [], cutOver: number | null = null) {
  return {
    waits,
    commandOf: vi.fn<OwnerWaitParts['commandOf']>((_wait, asked) => asked ?? DEFAULT_COMMAND),
    foldDecision: vi.fn<OwnerWaitParts['foldDecision']>(),
    answersOfTheDecisions: vi.fn<OwnerWaitParts['answersOfTheDecisions']>(() => [{ answer: 'yes', scope: `[${CARD}]`, commands: ['pnpm run x'], named: ['Q1'] }]),
    closeWaitsOfAnEndedCard: vi.fn<OwnerWaitParts['closeWaitsOfAnEndedCard']>(),
    eventsOf: vi.fn<OwnerWaitParts['eventsOf']>(({ types, keys, limit }) => journal.filter(each => types?.includes(each.type!) === true && (keys === undefined || keys.includes(each.dedupe_key!))).slice(0, limit) as CardBusEvent[]),
    latestIdOf: vi.fn<OwnerWaitParts['latestIdOf']>(type => type === DECISIONS_CUT_OVER ? cutOver : null),
    endAfterTheWaitOpened: vi.fn<OwnerWaitParts['endAfterTheWaitOpened']>(() => null),
    waitClosedBefore: vi.fn<OwnerWaitParts['waitClosedBefore']>(() => false),
  }
}

function cardParts(waits = rowsInMemory(), uncovered = false) {
  return {
    waits,
    archiveSpentDecisions: vi.fn<CardWaitParts['archiveSpentDecisions']>(),
    prRow: vi.fn<CardWaitParts['prRow']>(pr => pr === PR ? { card_id: CARD } : undefined),
    prsOfCard: vi.fn<CardWaitParts['prsOfCard']>(() => [PR]),
    foldCard: vi.fn<CardWaitParts['foldCard']>(),
    foldCardBody: vi.fn<CardWaitParts['foldCardBody']>(),
    amendLeavesTheWidenOfTheWaitUncovered: vi.fn<CardWaitParts['amendLeavesTheWidenOfTheWaitUncovered']>(() => uncovered),
    closeWaitsOfAnEndedCard: vi.fn<CardWaitParts['closeWaitsOfAnEndedCard']>(),
  }
}

function foldOwner(type: string, payload: Record<string, unknown>, parts = ownerParts(), row: Partial<StoredEvent> = {}) {
  OWNER_WAIT_FOLDS[type]!(parts, event(type, payload, row))
  return parts
}

function foldCard(type: string, payload: Record<string, unknown> = {}, parts = cardParts(), row: Partial<StoredEvent> = {}) {
  CARD_WAIT_FOLDS[type]!(parts, event(type, payload, row))
  return parts
}

describe('the folds of the owner waits work over rows that have no database behind them', () => {
  const asked = { id: 'Q1', need: 'decision', text: ' which one ', card: CARD, request: 3 }

  it('an opened wait is written once with its trimmed text and its command', () => {
    const { waits, commandOf } = foldOwner(OWNER_WAIT_OPENED, asked)

    expect(waits.standingBeside).toHaveBeenCalledExactlyOnceWith({ id: 'Q1', card: CARD, need: 'decision', text: 'which one', prefix: 'Q' })
    expect(commandOf).toHaveBeenCalledExactlyOnceWith({ id: 'Q1', need: 'decision', card: CARD, pr: null }, null)
    expect(waits.open).toHaveBeenCalledExactlyOnceWith({ id: 'Q1', need: 'decision', text: 'which one', command: DEFAULT_COMMAND, card: CARD, pr: null }, event(OWNER_WAIT_OPENED, asked))
  })

  it('a wait beside a standing one is refused, naming its own id or the wait that stands', () => {
    expect(() => foldOwner(OWNER_WAIT_OPENED, asked, ownerParts(rowsInMemory({}, { id: 'Q1', sameId: true })))).toThrow('Q1 is refused: Q1 is already opened')
    expect(() => foldOwner(OWNER_WAIT_OPENED, asked, ownerParts(rowsInMemory({}, { id: 'Q5', sameId: false })))).toThrow(`Q1 is refused: the same reason is already open on card #${CARD} as Q5`)
  })

  it('a wait that names no action of the owner is refused', () => {
    const { request, ...unasked } = asked
    const noAction = 'the bus names no owner action'

    expect(request).toBe(3)
    expect(() => foldOwner(OWNER_WAIT_OPENED, unasked)).toThrow(noAction)
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...unasked, need: 'merge', command: 'x' })).toThrow(noAction)
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...asked, need: 'command' })).toThrow('a command wait names no command')
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...asked, need: 'other' })).toThrow('need is not one of')
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...asked, text: ' ' })).toThrow('text is empty')
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...asked, id: 'W1' })).toThrow('id is not Q<N>')
    expect(() => foldOwner(OWNER_WAIT_OPENED, { ...asked, pr: 'x' })).toThrow('pr is not valid')
    for (const named of [{ need: 'merge', pr: PR }, { pr: PR }, { command: 'x' }, { need: 'command', command: 'x' }])
      expect(foldOwner(OWNER_WAIT_OPENED, { ...unasked, ...named }).waits.open).toHaveBeenCalledOnce()
  })

  it('a wait is closed only while it is open', () => {
    const answered = { id: 'Q1', answer: ' yes ' }

    expect(foldOwner(OWNER_WAIT_CLOSED, answered, ownerParts(rowsInMemory({ Q1: OPEN_WAIT }))).waits.close).toHaveBeenCalledExactlyOnceWith('Q1', { answer: 'yes', event: EVENT })
    expect(foldOwner(OWNER_WAIT_CLOSED, { ...answered, id: 'W4' }, ownerParts(rowsInMemory({ W4: OPEN_WAIT }))).waits.close).toHaveBeenCalledOnce()
    expect(() => foldOwner(OWNER_WAIT_CLOSED, answered, ownerParts(rowsInMemory({ Q1: CLOSED_WAIT })))).toThrow('Q1 is already closed')
    expect(() => foldOwner(OWNER_WAIT_CLOSED, answered)).toThrow('Q1 was never opened')
    expect(() => foldOwner(OWNER_WAIT_CLOSED, { ...answered, answer: '' })).toThrow('answer is empty')
    expect(() => foldOwner(OWNER_WAIT_CLOSED, { ...answered, id: 'X1' })).toThrow('id is not Q<N> or W<N>')
  })

  it('a wait whose card or pull request ended after it opened is closed by its own opening, and its recorded closing is taken after that', () => {
    const parts = ownerParts()
    parts.endAfterTheWaitOpened.mockReturnValue(`card #${CARD} dropped`)
    foldOwner(OWNER_WAIT_OPENED, { ...asked, pr: PR }, parts)
    expect(parts.endAfterTheWaitOpened).toHaveBeenCalledExactlyOnceWith({ card: CARD, pr: PR, openedAt: TS })
    expect(parts.waits.close).toHaveBeenCalledExactlyOnceWith('Q1', { answer: `card #${CARD} dropped`, event: EVENT })
    expect(foldOwner(OWNER_WAIT_OPENED, asked).waits.close).not.toHaveBeenCalled()

    const opening = { id: 11, type: OWNER_WAIT_OPENED, dedupe_key: `${OWNER_WAIT_OPENED}:Q1` }
    const closed = ownerParts(rowsInMemory({ Q1: CLOSED_WAIT }), [opening])
    closed.waitClosedBefore.mockImplementation((id, eventId) => id === 'Q1' && eventId === opening.id + 1)
    expect(foldOwner(OWNER_WAIT_CLOSED, { id: 'Q1', answer: 'yes' }, closed).waits.close).toHaveBeenCalledExactlyOnceWith('Q1', { answer: 'yes', event: EVENT })
    expect(() => foldOwner(OWNER_WAIT_CLOSED, { id: 'Q1', answer: 'yes' }, ownerParts(rowsInMemory({ Q1: CLOSED_WAIT }), [opening]))).toThrow('Q1 is already closed')
  })

  it('of the open waits only the one that something ended after it opened is closed, on the event that opened it', () => {
    const parts = ownerParts()
    parts.waits.openNow.mockReturnValue([
      { id: 'Q1', card: CARD, pr: PR, openedAt: TS, event: 11 },
      { id: 'Q2', card: null, pr: null, openedAt: TS, event: 12 },
    ])
    parts.endAfterTheWaitOpened.mockImplementation(({ card }) => card === CARD ? `card #${CARD} dropped` : null)
    closeWaitsOpenedBeforeTheEndOn(parts)

    expect(parts.endAfterTheWaitOpened).toHaveBeenCalledWith({ card: CARD, pr: PR, openedAt: TS })
    expect(parts.waits.close).toHaveBeenCalledExactlyOnceWith('Q1', { answer: `card #${CARD} dropped`, event: 11 })
  })

  it('the closing of a wait whose opening was refused is passed over', () => {
    const refused = { type: REJECTED, dedupe_key: `${REJECTED}:${OWNER_WAIT_OPENED}:Q1` }
    const parts = foldOwner(OWNER_WAIT_CLOSED, { id: 'Q1', answer: 'yes' }, ownerParts(rowsInMemory(), [refused]))

    expect(parts.waits.close).not.toHaveBeenCalled()
    expect(parts.eventsOf).toHaveBeenCalledExactlyOnceWith({ types: [REJECTED], keys: [refused.dedupe_key], limit: 1 })
    expect(() => foldOwner(OWNER_WAIT_CLOSED, { id: 'Q2', answer: 'yes' }, ownerParts(rowsInMemory(), [refused]))).toThrow('Q2 was never opened')
  })

  it('a witness downgrade opens a decision wait that names its actions', () => {
    const downgrade = { reason: WITNESS_DOWNGRADE, actions: ['keep W1', 'drop W2'] }
    const parts = foldOwner(CARD_WAITING, downgrade)
    const id = `W${EVENT}`

    expect(parts.waits.standingBeside).toHaveBeenCalledExactlyOnceWith({ id, card: CARD, need: 'decision', text: 'keep W1; drop W2', prefix: 'W' })
    expect(parts.waits.open).toHaveBeenCalledExactlyOnceWith({ id, need: 'decision', text: 'keep W1; drop W2', command: DEFAULT_COMMAND, card: CARD, pr: null }, event(CARD_WAITING, downgrade))
    expect(parts.closeWaitsOfAnEndedCard).toHaveBeenCalledExactlyOnceWith(CARD, EVENT)
    expect(foldOwner(CARD_WAITING, { reason: 'other' }).waits.open).not.toHaveBeenCalled()
    for (const actions of [undefined, [], ['keep W1', '']])
      expect(() => foldOwner(CARD_WAITING, { ...downgrade, actions })).toThrow('names no action for the owner')
    expect(() => foldOwner(CARD_WAITING, downgrade, ownerParts(), { card_id: null })).toThrow('names no card')
  })

  it('a witness downgrade with questions opens one wait for each, and a standing one does not stop the other', () => {
    const questions = ['W1', 'W2'].map(id => ({ contract: 1, id, kind: 'dropped-witness', card: CARD, text: `weaker ${id}?`, paths: [], options: [{ label: 'allow', effect: 'let it in', action: 'allow-downgrade' }, { label: 'keep', effect: 'leave it' }], recommended: 2, why: 'it proves less' }))
    const downgrade = { reason: WITNESS_DOWNGRADE, actions: ['lower W1', 'lower W2'], questions }
    const opened = (parts: ReturnType<typeof ownerParts>) => parts.waits.open.mock.calls.map(([wait]) => [wait.id, wait.text])
    expect(opened(foldOwner(CARD_WAITING, downgrade))).toEqual([[`W${EVENT}.1`, 'weaker W1?'], [`W${EVENT}.2`, 'weaker W2?']])
    expect(opened(foldOwner(CARD_WAITING, { ...downgrade, actions: ['lower W1'], questions: questions.slice(0, 1) }))).toEqual([[`W${EVENT}`, 'weaker W1?']])

    const oneStands = ownerParts()
    oneStands.waits.standingBeside.mockImplementation(({ text }) => text === 'weaker W1?' ? { id: 'W3' } as ReturnType<WaitRows['standingBeside']> : null)
    expect(opened(foldOwner(CARD_WAITING, downgrade, oneStands))).toEqual([[`W${EVENT}.2`, 'weaker W2?']])

    expect(() => foldOwner(CARD_WAITING, { ...downgrade, questions: questions.slice(0, 1) })).toThrow('names no action for the owner')
    expect(() => foldOwner(CARD_WAITING, { ...downgrade, questions: [questions[0], { ...questions[1], options: [] }] })).toThrow('asks a question the contract refuses')
  })

  it('a decision recorded before the cut-over closes the waits it answers, and a later one closes none', () => {
    const opened = [{ id: 4, type: OWNER_WAIT_OPENED, data: { command: 'pnpm run x' } }, { id: 5, type: OWNER_WAIT_OPENED, data: { command: 'pnpm run y' } }, { id: 6, type: OWNER_WAIT_OPENED, data: null }]
    for (const type of [DECISION_RECORDED, DECISIONS_IMPORTED]) {
      const before = foldOwner(type, {}, ownerParts(rowsInMemory(), opened, EVENT + 1))
      expect(before.foldDecision).toHaveBeenCalledExactlyOnceWith(event(type))
      expect(before.waits.closeAnswered).toHaveBeenCalledExactlyOnceWith({ scope: `[${CARD}]`, named: ['Q1'], openedBy: [4] }, { answer: 'yes', event: EVENT })
      for (const cutOver of [EVENT, null])
        expect(foldOwner(type, {}, ownerParts(rowsInMemory(), opened, cutOver)).waits.closeAnswered).not.toHaveBeenCalled()
    }
  })
})

describe('the folds of the cards close their waits over rows that have no database behind them', () => {
  it('an ended card folds first, then its waits close and its spent decisions leave', () => {
    for (const type of [MERGE_DONE, CARD_CLOSED, CARD_MOVED]) {
      const parts = foldCard(type)
      expect(parts.closeWaitsOfAnEndedCard).toHaveBeenCalledExactlyOnceWith(CARD, EVENT)
      expect(parts.foldCard.mock.invocationCallOrder[0]).toBeLessThan(parts.closeWaitsOfAnEndedCard.mock.invocationCallOrder[0]!)
      expect(parts.closeWaitsOfAnEndedCard.mock.invocationCallOrder[0]).toBeLessThan(parts.archiveSpentDecisions.mock.invocationCallOrder[0]!)
    }
  })

  it('a drop closes the waits on the pull requests of the card and checks the children it names', () => {
    const parts = foldCard(CARD_DROPPED, { children: [8, 9], reason: 'cut in two' })

    expect(parts.foldCard).toHaveBeenCalledOnce()
    expect(parts.closeWaitsOfAnEndedCard).toHaveBeenCalledExactlyOnceWith(CARD, EVENT)
    expect(parts.waits.closeOnPrsOfTheDroppedCard).toHaveBeenCalledExactlyOnceWith(CARD, [PR], { answer: `card #${CARD} dropped`, event: EVENT })
    expect(parts.archiveSpentDecisions).toHaveBeenCalledOnce()
    expect(foldCard(CARD_DROPPED).foldCard).toHaveBeenCalledOnce()
    expect(foldCard(CARD_DROPPED, {}, cardParts(), { card_id: null }).waits.closeOnPrsOfTheDroppedCard).not.toHaveBeenCalled()
    for (const children of ['8', [], ['8'], [0], [CARD]])
      expect(() => foldCard(CARD_DROPPED, { children, reason: 'cut' })).toThrow('children is not a list of card numbers')
    expect(() => foldCard(CARD_DROPPED, { children: [8] })).toThrow('names no reason')
  })

  it('an admission closes the downgrade and admit waits, and an amend the decisions it covers', () => {
    const amended = { answer: `card #${CARD} amended`, event: EVENT }
    const parts = foldCard(CARD_ADMITTED, { source: AMEND_SOURCE })

    expect(parts.foldCard).toHaveBeenCalledOnce()
    expect(parts.foldCardBody).toHaveBeenCalledOnce()
    expect(parts.waits.closeNamedBefore).toHaveBeenCalledExactlyOnceWith(CARD, 'W', { answer: `card #${CARD} admitted`, event: EVENT })
    expect(parts.waits.closeCommandsBefore).toHaveBeenCalledExactlyOnceWith(CARD, `${ADMIT_COMMAND} `, amended)
    expect(parts.amendLeavesTheWidenOfTheWaitUncovered).toHaveBeenCalledExactlyOnceWith(CARD, 0, EVENT)
    expect(parts.waits.closeDecisionsBefore).toHaveBeenCalledExactlyOnceWith(CARD, amended)
    expect(foldCard(CARD_ADMITTED).waits.closeDecisionsBefore).not.toHaveBeenCalled()
    expect(foldCard(CARD_ADMITTED, { source: AMEND_SOURCE }, cardParts(rowsInMemory(), true)).waits.closeDecisionsBefore).not.toHaveBeenCalled()
    expect(foldCard(CARD_ADMITTED, { source: AMEND_SOURCE }, cardParts(), { card_id: null }).waits.closeDecisionsBefore).not.toHaveBeenCalled()
  })

  it('a closed pull request answers its merge waits by how it ended', () => {
    const closedBy = (payload: Record<string, unknown>, pr: number | null = PR) => {
      const parts = cardParts()
      closeTheWaitsOfAClosedPr(parts, event(PR_CLOSED, payload, { pr }))
      return parts
    }

    const merged = closedBy({ merged: true })
    expect(merged.waits.closeMergesOfPr).toHaveBeenCalledExactlyOnceWith(PR, { answer: `PR #${PR} merged`, event: EVENT })
    expect(merged.closeWaitsOfAnEndedCard).toHaveBeenCalledExactlyOnceWith(CARD, EVENT)
    expect(merged.archiveSpentDecisions).toHaveBeenCalledOnce()
    expect(closedBy({ merged: false }).waits.closeMergesOfPr).toHaveBeenCalledExactlyOnceWith(PR, { answer: `PR #${PR} closed`, event: EVENT })
    expect(closedBy({}, PR + 1).closeWaitsOfAnEndedCard).toHaveBeenCalledExactlyOnceWith(null, EVENT)
    expect(() => closedBy({}, null)).toThrow('needs a pr')
  })

  it('only the waits of a merged, closed or dropped card close with it', () => {
    const closedIn = (state: string | null, cardId: number | null = CARD) => {
      const closeOpenWaitsOfCard = vi.fn<(cardId: number, answer: string, eventId: number) => void>()
      closeWaitsOfAnEndedCardOn({ cardStatesAmong: ids => new Map(ids.map(id => [id, state])), closeOpenWaitsOfCard }, cardId, EVENT)
      return closeOpenWaitsOfCard.mock.calls
    }

    for (const state of ['merged', 'closed', 'dropped'])
      expect(closedIn(state)).toEqual([[CARD, `card #${CARD} ${state}`, EVENT]])
    expect([closedIn('running'), closedIn(null), closedIn('merged', null)]).toEqual([[], [], []])
  })

  it('the waits left open on ended cards are closed in the order of their ids', () => {
    const append = vi.fn<(draft: { dedupeKey: string, payload: unknown }) => boolean>(() => true)
    const open: Record<number, string[]> = { 7: ['Q3', 'Q1'], 8: ['Q2'], 9: ['Q4'] }
    const openWaitsOfCard = (card: number) => open[card]!.map(id => ({ id, state: OPEN_WAIT, need: 'decision', card_id: card, pr: null }))
    const closed = closeWaitsOfEndedCardsOn({ cardsWithAState: () => new Map([[7, 'merged'], [8, 'dropped'], [9, 'running']]), openWaitsOfCard, append }, TS)

    expect(closed).toEqual(['Q1', 'Q2', 'Q3'])
    expect(append.mock.calls.map(([draft]) => draft)).toEqual([['Q1', 7, 'merged'], ['Q2', 8, 'dropped'], ['Q3', 7, 'merged']].map(([id, cardId, state]) => ({ ts: TS, type: OWNER_WAIT_CLOSED, actor: 'reducer', cardId, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:card-${state}`, payload: { id, answer: `card #${cardId} ${state}` }, legacy: false })))
  })
})
