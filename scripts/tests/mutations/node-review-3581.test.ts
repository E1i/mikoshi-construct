/* eslint-disable test/prefer-lowercase-title -- card #3581 asks each title to be the id of its mutation */
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { Effort } from '../../ports/client/contract.js'
import { expect, it } from 'vitest'
import { fullReview } from '../../nodes/review/review-depth.js'
import { reviewSession } from '../../nodes/review/review-session.js'
import { REVIEW_MODEL_VARIABLE } from '../../ports/session.js'

const LEASE: Lease = { taskKey: 'review:now', queue: 'review', cardId: 3581, pr: 1, head: 'c'.repeat(40), leaseGen: 1, actor: 'worker:review:w' }
const MODEL = 'a-review-model'

function sessionEffortUnder(effort: Effort | null): Effort | null | undefined {
  const client = { roleText: () => '/role.md', modelFor: () => ({ model: MODEL, effort }) }
  return reviewSession(client, '/repo', '/reviews', 's-1', LEASE, fullReview('a fixed plan'), { [REVIEW_MODEL_VARIABLE]: MODEL }).effort
}

it('M1f61bab6980fd7fdc384cdbb90bfe575ba4b2fb168109cec3c217123f27d1af7', () => {
  expect(sessionEffortUnder('high')).toBe('high')
  expect(sessionEffortUnder(null)).toBeUndefined()
})
