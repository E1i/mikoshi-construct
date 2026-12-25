import type { BusCard, BusFacts } from '../../src/commands/board/bus.js'
import type { Goal, PlanProgress } from '../../src/commands/board/goal.js'
import type { CardStage } from '../../src/commands/board/live-view.js'
import { describe, expect, it } from 'vitest'
import { planLine } from '../../src/commands/board/goal.js'
import { backlogCards, backlogLines, boardScreens, flowLines, goalLines, inLiveView, matrixLines, progressBar, pulseLines, screenLines, servicesLines, standingLine, standingOf } from '../../src/commands/board/screens.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'

const OWNER_LIFTED = { lifter: 'owner', decision: null } as const

function card(id: number, state: string | null, lane: string | null = null, line: string | null = null, stage: CardStage = 'planned'): BusCard {
  return { id, state, stage, lane, line, since: null, body: true, closed: false, closedAt: null }
}

function noFacts(overrides: Partial<BusFacts> = {}): BusFacts {
  return { at: '2026-10-02T12:00:00.000Z', goal: null, waits: [], pulse: null, slots: [], cards: [], services: [], matrices: [], failure: null, reviewQueue: 0, ...overrides }
}

function plan(title: string, delivered: number, total: number): PlanProgress {
  const queued = total - delivered
  return { id: title, title, goal: 'a goal', delivered, total, remainder: queued, stages: { queued, in_progress: 0, review: 0, delivered }, cards: [], gate: { word: 'VEDETIRUN', status: 'open', ratchet: { status: 'read', violations: [{ row: 'gate:bus', value: 2 }] } }, deliveredRecently: 1 }
}

describe('the board screens', () => {
  it('the services screen draws no overhead line: the overhead reading is drawn by the LEDGER on the page', () => {
    const overhead = {
      cards: [{ card: 7, workMs: 600_000, gatesMs: 600_000, reviewMs: 300_000, answerMs: 0, waitMs: 360_000, ciMs: 0, pipelineMs: 1_260_000, totalMs: 1_860_000 }],
      days: [{ day: '2026-10-02', shape: 'implement/construct/S', cards: 1, normMs: 1_800_000, workMs: 600_000, gatesMs: 600_000, reviewMs: 300_000, answerMs: 0, waitMs: 360_000, ciMs: 0, pipelineMs: 1_260_000, totalMs: 1_860_000 }],
    }
    for (const all of [false, true])
      expect(boardScreens(noFacts({ overhead }), PLAIN_LORE, all).screens[2]!.lines.some(line => line.startsWith('overhead'))).toBe(false)
  })

  it('the board opens with one plan line per open plan, and has none when the bus holds no open plan', () => {
    const goal: Goal = { plans: [plan('Plan 0.45', 2, 3), plan('Plan 0.46', 0, 1)], backlog: 4 }
    const lines = goal.plans.map(each => `${progressBar(each.delivered, each.total)} ${planLine(each, goal.backlog)}`)
    expect(goalLines(noFacts({ goal }), PLAIN_LORE)).toEqual(lines)
    expect(screenLines(noFacts({ goal }), PLAIN_LORE).slice(0, 4)).toEqual(['Flow', ...lines, 'planned (0): —'])
    expect(screenLines(noFacts(), PLAIN_LORE).slice(0, 2)).toEqual(['Flow', 'planned (0): —'])
  })

  it('the text board lists a wait the window lifts under the window, not under waits for you', () => {
    const since = '2026-10-02T11:00:00.000Z'
    const waits = [
      { id: 'Q1', need: 'decision' as const, text: 'which path?', command: null, card: 10, pr: null, since, ...OWNER_LIFTED },
      { id: 'Q2', need: 'decision' as const, text: 'widen to the importer?', command: null, card: 11, pr: null, since, lifter: 'window' as const, decision: 'D-441' },
    ]
    expect(screenLines(noFacts({ waits }), PLAIN_LORE).slice(1, 3)).toEqual([
      'waits for you · 1 · — · Q1 decision #10 (which path? · owner runs: construct-answer Q1 <option> [comment])',
      'waits for the window · 1 · — · Q2 decision #11 (widen to the importer? · window runs: construct-answer Q2 <option> [comment])',
    ])
  })

  it('the text board prints the plan line and waits for you only when not empty', () => {
    const goal: Goal = { plans: [plan('Plan 0.45', 2, 7)], backlog: 3 }
    const since = '2026-10-02T11:00:00.000Z'
    const waits = [
      { id: 'Q1', need: 'decision' as const, text: 'which path?', command: null, card: 10, pr: null, since, ...OWNER_LIFTED },
      { id: 'Q2', need: 'merge' as const, text: 'changes architecture/security-invariants.md', command: null, card: 12, pr: 669, since, ...OWNER_LIFTED },
      { id: 'Q3', need: 'command' as const, text: 'the merge queue runs unswitched', command: 'pnpm decisions:add "[owner] allow-live merge"', card: null, pr: null, since, ...OWNER_LIFTED },
    ]
    const goalLine = '[███░░░░░░░] Plan 0.45: merged 2 of 7 · in work 0 · review 0 · queue 5 · remainder 5 · gate VEDETIRUN: open · ratchet: gate:bus 2 · +1 in 24 h · backlog: 3'
    expect(screenLines(noFacts({ goal, waits }), PLAIN_LORE).slice(0, 3)).toEqual(['Flow', goalLine, 'waits for you · 3 · — · Q1 decision #10 (which path? · owner runs: construct-answer Q1 <option> [comment]) · Q2 merge PR #669 (changes architecture/security-invariants.md · owner runs: merge PR #669 (owner)) · Q3 command (the merge queue runs unswitched · owner runs: construct-answer Q3 <option> [comment])'])
    expect(screenLines(noFacts({ goal }), PLAIN_LORE).slice(0, 3)).toEqual(['Flow', goalLine, 'planned (0): —'])
    const backlog = [card(8, 'in_review', null, '#8 eight', 'review'), card(9, 'in_review', null, '#9 nine', 'answer/changes'), card(4, 'running', null, '#4 four', 'ready')]
    expect(backlogLines(backlog, PLAIN_LORE)).toEqual(['  #8 eight · review', '  #9 nine · answer/changes', '  #4 four · ready'])
  })

  it('flow columns read the stage: planned, in work and answer/changes, review, ready, and leave every other stage and state out', () => {
    const cards = [card(1, 'queued'), card(2, 'running', null, null, 'in work'), card(3, 'changes', null, null, 'answer/changes'), card(4, 'in_review', null, null, 'review'), card(5, 'ready', null, null, 'ready'), card(6, 'merged', null, null, 'merged'), card(7, 'fell'), card(8, null), card(9, 'stopped', null, null, 'answer/changes'), card(10, 'stopped', null, null, 'stopped')]
    expect(flowLines(cards, PLAIN_LORE)).toEqual([
      'planned (1): #1',
      'in work (3): #2 · #3 · #9',
      'in review (1): #4',
      'ready to merge (1): #5',
    ])
    expect(flowLines([], PLAIN_LORE)).toEqual(['planned (0): —', 'in work (0): —', 'in review (0): —', 'ready to merge (0): —'])
  })

  it('backlog groups every card by its stage and keeps the order the cards arrive in within a stage, whatever lane a card sits in', () => {
    const cards = [card(4, 'stopped', 'b', 'card:#4 delta', 'stopped'), card(3, 'merged', 'a', '#3 gamma', 'merged'), card(1, 'queued', 'b', 'card: #1 alpha'), card(2, null, null, null)]
    expect(backlogLines(cards, PLAIN_LORE)).toEqual([
      '  #1 alpha · planned',
      '  #2 · planned',
      '  #3 gamma · merged',
      '  #4 delta · stopped',
    ])
  })

  it('backlog keeps a card closed less than 12 hours ago even when its cards row still reads a live state, and hides one closed earlier', () => {
    const closedAt = (hoursAgo: number): string => new Date(Date.parse('2026-10-02T12:00:00.000Z') - hoursAgo * 3_600_000).toISOString()
    const cards = [
      { ...card(1, 'running', null, '#1 fresh'), closed: true, closedAt: closedAt(1), since: closedAt(30) },
      { ...card(2, 'in_review', null, '#2 old'), closed: true, closedAt: closedAt(13), since: closedAt(30) },
    ]
    expect(backlogCards(cards, '2026-10-02T12:00:00.000Z', false).map(c => c.id)).toEqual([1])
  })

  it('services names each running session and says so when none runs', () => {
    expect(servicesLines(noFacts(), PLAIN_LORE)).toEqual(['no session is running'])
    expect(servicesLines(noFacts({ services: [{ role: 'answer', task: '#5', tree: null, step: 'answer abcdef1' }, { role: 'implementer', task: '#6', tree: '/t', step: 'started' }] }), PLAIN_LORE)).toEqual([
      'answer · #5 · — · answer abcdef1',
      'implementer · #6 · /t · started',
    ])
  })

  it('the services screen shows the latest check matrix of each PR: its counts at its head, or why it was a full run', () => {
    const facts = noFacts({ matrices: [
      { pr: 921, head: null, full: 'the change touches the harness', killed: 0, survived: 0, notRun: 0 },
      { pr: 922, head: 'abcdef1234567890abcdef1234567890abcdef12', full: null, killed: 3, survived: 1, notRun: 2 },
    ] })
    expect(matrixLines(facts, PLAIN_LORE)).toEqual([
      'matrix · PR #921 · — · full run: the change touches the harness',
      'matrix · PR #922 · — · killed 3 · survived 1 · not run 2 @ abcdef1',
    ])
    expect(screenLines(facts, PLAIN_LORE).slice(-3, -1)).toEqual(matrixLines(facts, PLAIN_LORE))
    expect(matrixLines(noFacts(), PLAIN_LORE)).toEqual([])
  })

  it('the board is three screens, Flow, Backlog and Services, and a footer, and its lines are those screens in order', () => {
    const facts = noFacts({ cards: [card(1, 'queued', 'a')], pulse: '2026-10-02T11:58:00.000Z' })
    const { screens, footer } = boardScreens(facts, PLAIN_LORE)
    expect(screens.map(screen => screen.title)).toEqual(['Flow', 'Backlog', 'Services'])
    expect(screens[2]!.lines).toEqual([...servicesLines(facts, PLAIN_LORE), ...pulseLines(facts, PLAIN_LORE)])
    expect(screenLines(facts, PLAIN_LORE)).toEqual([...screens.flatMap(screen => [screen.title, ...screen.lines]), footer])
  })

  it('the screen opens with Flow and shows the pulse and the slots in use', () => {
    const facts = noFacts({ pulse: '2026-10-02T11:58:00.000Z', slots: [{ queue: 'answer', used: 0, total: 5 }, { queue: 'review', used: 2, total: null }] })
    expect(screenLines(facts, PLAIN_LORE)[0]).toBe('Flow')
    expect(pulseLines(facts, PLAIN_LORE)).toEqual(['bus · pulse · — · pulse 2 min ago · slots in use: answer 0/5, review 2'])
    expect(pulseLines(noFacts(), PLAIN_LORE)).toEqual(['bus · pulse · — · no pulse recorded · slots in use: none in use'])
    expect(screenLines(noFacts(), PLAIN_LORE)[0]).toBe('Flow')
  })

  it('the footer names the agents at work, the last failure and the review queue', () => {
    const lines = screenLines(noFacts({ failure: 'card #8 fell at 2026-10-02T11:00:00.000Z', reviewQueue: 3, services: [{ role: 'merge', task: '#1', tree: null, step: 'merge' }] }), PLAIN_LORE)
    expect(lines.at(-1)).toBe('agents at work: 1 · last failure: card #8 fell at 2026-10-02T11:00:00.000Z · review queue: 3 · geek mode: --geek')
    expect(screenLines(noFacts(), PLAIN_LORE).at(-1)).toBe('agents at work: 0 · last failure: none · review queue: 0 · geek mode: --geek')
  })

  it('the lore and plain screens say the same', () => {
    const facts = noFacts({ cards: [card(1, 'queued', 'a')], failure: 'card #1 fell' })
    expect(screenLines(facts, LORE)).toEqual(screenLines(facts, PLAIN_LORE))
  })
})

describe('the standing of a card', () => {
  const release: PlanProgress = { ...plan('factory-0.47', 0, 1), cards: [{ card: 2, mark: 'queued' }] }
  const running = card(1, 'running', null, '#1 one [x] · depends — · blocks —', 'in work')
  const inRelease = card(2, 'queued', null, '#2 two [x] · depends #1, #9 · blocks —')
  const held = card(3, 'queued', null, '#3 three [x] · depends — · blocks —')
  const waiting = card(4, 'stopped', null, '#4 four [x] · depends — · blocks —', 'stopped')
  const laneHead = card(5, 'queued', 'lane-2', '#5 five [x] · depends — · blocks —')
  const merged = card(6, 'merged', null, '#6 six [x] · depends — · blocks —', 'merged')
  const queuedCard = card(7, 'queued', null, '#7 seven [x] · depends — · blocks —')
  const facts = noFacts({
    goal: { plans: [release], backlog: 3 },
    cards: [running, inRelease, held, waiting, laneHead, merged, queuedCard],
    waits: [{ id: 'Q7', card: 4, pr: null, need: 'decision', text: 'which way?', command: null, since: '2026-10-02T11:00:00.000Z', ...OWNER_LIFTED }],
    laneHeads: [{ lane: 'lane-2', card: 5, reason: 'the lane is full' }],
    queued: [{ card: 7, queue: 'launch', since: null, behind: [] }],
  })
  const standing = standingOf(facts, new Map([[3, 'D-325 holds it']]))

  it('lIVE keeps every card the flow columns count, held or not, and the open release card, and leaves out a stopped or merged card', () => {
    expect(facts.cards.filter(each => inLiveView(each, standing)).map(each => each.id)).toEqual([1, 2, 3, 5, 7])
  })

  it('an owner hold keeps a running card and an open release card in LIVE and the running one names its hold', () => {
    const heldStanding = standingOf(facts, new Map([[1, 'D-325 holds it'], [2, 'D-325 holds it']]))
    expect(facts.cards.filter(each => inLiveView(each, heldStanding)).map(each => each.id)).toEqual([1, 2, 3, 5, 7])
    expect(standingLine(running, facts, heldStanding, PLAIN_LORE)).toBe('held: D-325 holds it')
    expect(standingLine(inRelease, facts, heldStanding, PLAIN_LORE)).toBe('release factory-0.47 · held: D-325 holds it')
  })

  it('a non-running card names its release and the first of hold, wait, open depends, lane and queue', () => {
    expect(facts.cards.map(each => standingLine(each, facts, standing, PLAIN_LORE))).toEqual([
      null,
      'release factory-0.47 · blocked by #1',
      'no open release · held: D-325 holds it',
      'no open release · waits: Q7 which way?',
      'no open release · waits: the lane is full',
      null,
      'no open release · waits: queued in launch, first in the queue · waited for a time the bus did not record',
    ])
  })

  describe('behind the head of a lane', () => {
    const behind = card(8, 'queued', 'lane-2', '#8 eight [x] · depends — · blocks —')
    const lineOf = (each: BusCard, overrides: Partial<BusFacts> = {}, held: ReadonlyMap<number, string> = new Map()): string | null => {
      const read = { ...facts, cards: [...facts.cards, each], ...overrides }
      return standingLine(each, read, standingOf(read, held), PLAIN_LORE)
    }

    it('a card behind the held head of its lane names that head and its reason', () => {
      expect(lineOf(behind)).toBe('no open release · waits behind #5: the lane is full')
      expect(lineOf({ ...behind, stage: 'queue' }, { queued: [{ card: 8, queue: 'launch', since: null, behind: [] }] })).toBe('no open release · waits behind #5: the lane is full')
    })

    it('its own hold, owner wait, open depends and head reason come before the head of the lane', () => {
      expect(lineOf(behind, {}, new Map([[8, 'D-325 holds it']]))).toBe('no open release · held: D-325 holds it')
      expect(lineOf(behind, { waits: [{ ...facts.waits[0]!, card: 8 }] })).toBe('no open release · waits: Q7 which way?')
      expect(lineOf({ ...behind, line: '#8 eight [x] · depends #1 · blocks —' })).toBe('no open release · blocked by #1')
      expect(lineOf(behind, { laneHeads: [...facts.laneHeads!, { lane: 'lane-2', card: 8, reason: 'its own reason' }] })).toBe('no open release · waits: its own reason')
    })

    it('a card with no lane, in a lane with no recorded head, or stopped keeps the line without a blocker', () => {
      const none = 'no open release · no blocker recorded'
      expect(lineOf({ ...behind, lane: null })).toBe(none)
      expect(lineOf({ ...behind, lane: 'lane-3' })).toBe(none)
      expect(lineOf(behind, { laneHeads: undefined })).toBe(none)
      expect(lineOf({ ...behind, state: 'stopped', stage: 'stopped' })).toBe(none)
    })
  })

  it('the text backlog appends the standing to the stage and the lore says the same', () => {
    const lines = screenLines(facts, PLAIN_LORE, false, new Map([[3, 'D-325 holds it']]))
    expect(lines).toContain('  #3 three [x] · depends — · blocks — · planned · no open release · held: D-325 holds it')
    expect(lines).toContain('  #1 one [x] · depends — · blocks — · in work')
    expect(screenLines(facts, LORE, false, new Map([[3, 'D-325 holds it']]))).toEqual(lines)
  })
})
