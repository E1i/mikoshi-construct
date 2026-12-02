import type { FreedSession, ModuleUses, NextCard, OverlapDeclarations, SessionNext } from '../../core/order/overlap.js'
import { describe, expect, it } from 'vitest'
import { compatibleCards, sessionNext, sessionTaking } from '../../core/order/overlap.js'

const DECLARATIONS: OverlapDeclarations = {
  modules: [
    { module: 'node-launch', layer: 'nodes', paths: ['scripts/nodes/launch/'], exclude: [], shared: [] },
    { module: 'plan', layer: 'core', paths: ['scripts/core/order/'], exclude: [], shared: [] },
    { module: 'docs', layer: 'docs', paths: ['docs/'], exclude: [], shared: [] },
  ],
  contention: [],
  derived: [],
}

const USES: ModuleUses = [{ module: 'node-launch', may_use: ['plan'] }, { module: 'plan', may_use: [] }, { module: 'docs', may_use: [] }]

const card = (cardId: number, ...touches: string[]): NextCard => ({ cardId, touches })

interface SessionRun {
  done: { cardId: number, tree: string, pr: number }[]
  end: Extract<SessionNext, { kind: 'end' }>['reason']
}

function runSession(first: NextCard, queue: readonly NextCard[], contextLineAfter: number): SessionRun {
  const session = 'one-session'
  const queued = [...queue]
  const done: SessionRun['done'] = []
  let current = first
  for (;;) {
    done.push({ cardId: current.cardId, tree: `worktrees/${current.cardId}`, pr: 1000 + current.cardId })
    const ended: FreedSession = { cardId: current.cardId, session, touches: current.touches, atContextLine: done.length >= contextLineAfter }
    const next = sessionNext(ended, queued, DECLARATIONS, USES)
    if (next.kind === 'end')
      return { done, end: next.reason }
    const at = queued.findIndex(each => each.cardId === next.cardId)
    current = queued.splice(at, 1)[0]!
  }
}

describe('a session takes the next compatible card', () => {
  it('does two compatible queued cards in one session, each in its own tree and pull request, and ends when no compatible card is queued', () => {
    const run = runSession(card(1, 'scripts/core/order/a.ts'), [card(2, 'docs/x.md'), card(3, 'scripts/nodes/launch/b.ts')], Number.POSITIVE_INFINITY)
    expect(run.done).toEqual([
      { cardId: 1, tree: 'worktrees/1', pr: 1001 },
      { cardId: 3, tree: 'worktrees/3', pr: 1003 },
    ])
    expect(run.end).toBe('no-compatible-card')
  })

  it('ends at the context line even when a compatible card is queued', () => {
    const run = runSession(card(1, 'scripts/core/order/a.ts'), [card(3, 'scripts/nodes/launch/b.ts')], 1)
    expect(run.done.map(each => each.cardId)).toEqual([1])
    expect(run.end).toBe('context-line')
  })

  it('does not take a card that touches a file the ended card touched', () => {
    expect(compatibleCards(['scripts/nodes/launch/a.ts'], ['scripts/nodes/launch/a.ts'], DECLARATIONS, USES)).toBe(false)
    expect(runSession(card(1, 'scripts/nodes/launch/a.ts'), [card(2, 'scripts/nodes/launch/a.ts')], Number.POSITIVE_INFINITY).end).toBe('no-compatible-card')
  })

  it('takes a card of the same module or of a module one may use, and no other', () => {
    expect(compatibleCards(['scripts/nodes/launch/a.ts'], ['scripts/nodes/launch/b.ts'], DECLARATIONS, USES)).toBe(true)
    expect(compatibleCards(['scripts/core/order/a.ts'], ['scripts/nodes/launch/b.ts'], DECLARATIONS, USES)).toBe(true)
    expect(compatibleCards(['scripts/nodes/launch/a.ts'], ['docs/x.md'], DECLARATIONS, USES)).toBe(false)
    expect(compatibleCards(['scripts/nodes/launch/a.ts'], ['nowhere/x.ts'], DECLARATIONS, USES)).toBe(false)
  })

  it('is not taken by its own card or by a session at its context line', () => {
    const freed: FreedSession = { cardId: 1, session: 's', touches: ['scripts/nodes/launch/a.ts'], atContextLine: false }
    expect(sessionTaking(card(1, 'scripts/nodes/launch/b.ts'), [freed], DECLARATIONS, USES)).toBeNull()
    expect(sessionTaking(card(2, 'scripts/nodes/launch/b.ts'), [{ ...freed, atContextLine: true }], DECLARATIONS, USES)).toBeNull()
    expect(sessionTaking(card(2, 'scripts/nodes/launch/b.ts'), [freed], DECLARATIONS, USES)).toBe(freed)
  })
})
