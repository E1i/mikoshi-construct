/* eslint-disable test/prefer-lowercase-title -- card #3621 asks each title to be the id of its mutation */
import { expect, it } from 'vitest'
import { TASK_ENQUEUED } from '../../core/events/events.js'
import { actionOfKey, identityOf, keyOf } from '../../core/queue.js'
import { DEFAULT_WORKTREE_HOME, WORKTREE_HOME_VARIABLE, worktreeHome } from '../../ports/worktree-home.js'

const CARD = 7
const PR = 70
const HEAD = 'a'.repeat(40)
const ACTION = 'fix-ci'
const ANSWER_TASK = { queue: 'answer', cardId: CARD, pr: PR, head: HEAD, action: ACTION } as const
const SET_HOME = '/trees/of-the-owner'

it('M589dea5e8ad2ef49399185fda7c892b447e08ea728282ebbabf2138952d13762', () => {
  const key = keyOf({ ...ANSWER_TASK, cardBody: 'c'.repeat(64) })
  const enqueued = { id: 1, ts: '2026-12-31T00:00:00.000Z', type: TASK_ENQUEUED, card_id: CARD, pr: PR, head: HEAD, dedupe_key: `${key}:enqueued`, payload: JSON.stringify({ queue: 'answer', task_key: key }) }
  expect(identityOf(enqueued)).toEqual({ key, queue: 'answer', cardId: CARD, generation: undefined })
})

it('M8a8e0725da28e29d262398817fb1dcbb37dd2b949ae2421cb2b28765e3f0bf9a', () => {
  expect(actionOfKey('answer', keyOf({ ...ANSWER_TASK, decision: 12, stop: 3 }))).toBe(ACTION)
})

it('M18973f59c8e8d79ff9825baf36be60d6a4765ec4791f618d7c2335ebdcffb7a2', () => {
  expect(worktreeHome({ [WORKTREE_HOME_VARIABLE]: '' })).toBe(DEFAULT_WORKTREE_HOME)
})

it('M61cf1aa4b9824488273577d2edd27772bd4c46d1a509dd45af7ab93787b385e9', () => {
  expect(worktreeHome({ [WORKTREE_HOME_VARIABLE]: SET_HOME })).toBe(SET_HOME)
})
