import { describe, expect, it } from 'vitest'
import { answerActionOf } from '../../../nodes/answer/answer-action.js'
import { requeuableKeyOf } from '../../../supervisor/requeuable-key.js'

const PR = 2198
const HEAD = 'c'.repeat(40)
const EARLIER_HEAD = 'b'.repeat(40)
const PLAIN = `answer:2298:${PR}:${HEAD}:card-body-f5b63122e0fd`

interface Task {
  task_key: string
  queue: string
  pr: number | null
  head: string | null
  state: string
}

const notLive = (task: Task): boolean => task.state !== 'queued' && task.state !== 'leased'

describe('case #2526: an answer to a changes verdict carries the verdict it answers', () => {
  it('a changes verdict names its own action, so an answer that left nothing on the head never takes its key', () => {
    expect(answerActionOf(16569265)).toBe('verdict-16569265')
    expect(answerActionOf(16569265)).not.toBe(answerActionOf(16569266))
  })

  it('a head with no changes verdict carries no action, so the red-CI answer keeps its plain key', () => {
    for (const verdict of [null, undefined, 0, -3, 1.5, '16569265'])
      expect(answerActionOf(verdict)).toBeUndefined()
  })

  it('the dead-end alarm on a changes card names the answer key on its head, not a later task of another queue', () => {
    const answered = `${PLAIN}:act-${answerActionOf(16569265)}`
    const tasks: Task[] = [
      { task_key: PLAIN, queue: 'answer', pr: PR, head: HEAD, state: 'completed' },
      { task_key: answered, queue: 'answer', pr: PR, head: HEAD, state: 'completed' },
      { task_key: `answer:2298:${PR}:${EARLIER_HEAD}`, queue: 'answer', pr: PR, head: EARLIER_HEAD, state: 'completed' },
      { task_key: `review:2298:${PR}:${HEAD}`, queue: 'review', pr: PR, head: HEAD, state: 'completed' },
    ]
    expect(requeuableKeyOf(tasks, { movers: ['answer'], pr: PR, head: HEAD }, notLive)).toBe(answered)
  })

  it('a live task is no key to requeue, and a card whose selecting queue holds no task on its head names none', () => {
    const live: Task[] = [{ task_key: PLAIN, queue: 'answer', pr: PR, head: HEAD, state: 'queued' }]
    expect(requeuableKeyOf(live, { movers: ['answer'], pr: PR, head: HEAD }, notLive)).toBeNull()
    const review: Task[] = [{ task_key: `review:2298:${PR}:${HEAD}`, queue: 'review', pr: PR, head: HEAD, state: 'completed' }]
    expect(requeuableKeyOf(review, { movers: ['answer'], pr: PR, head: HEAD }, notLive)).toBeNull()
  })
})
