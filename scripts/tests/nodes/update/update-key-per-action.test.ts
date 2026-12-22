import { describe, expect, it } from 'vitest'
import { CI_RERUN_ACTION, withTheRerunsMarked } from '../../../nodes/update/update-action.js'
import { requeuableKeyOf } from '../../../supervisor/requeuable-key.js'

const PR = 2209
const BESIDE = 2207
const HEAD = 'e'.repeat(40)
const PLAIN = `update:2309:${PR}:${HEAD}`

interface Task {
  task_key: string
  queue: string
  pr: number | null
  head: string | null
  state: string
}

const notLive = (task: Task): boolean => task.state !== 'queued' && task.state !== 'leased'

describe('case #2209: a CI rerun and the needs-update update on one head derive different keys', () => {
  it('an update candidate whose head has a CI rerun due is the rerun action; one on another head is not', () => {
    const rows = [{ pr: PR, head: HEAD }, { pr: BESIDE, head: 'f'.repeat(40) }]
    expect(withTheRerunsMarked(rows, [{ pr: PR, head: HEAD }])).toEqual([{ pr: PR, head: HEAD, action: CI_RERUN_ACTION }, { pr: BESIDE, head: 'f'.repeat(40) }])
  })

  it('once the rerun is spent, the needs-update update on the same head carries no action, so it keeps a key of its own', () => {
    const [rerun] = withTheRerunsMarked([{ pr: PR, head: HEAD }], [{ pr: PR, head: HEAD }])
    const [update] = withTheRerunsMarked([{ pr: PR, head: HEAD }], [])
    expect(rerun!.action).toBe(CI_RERUN_ACTION)
    expect(update!.action).toBeUndefined()
    expect(withTheRerunsMarked([{ pr: PR, head: HEAD }], [{ pr: PR, head: 'd'.repeat(40) }])[0]!.action).toBeUndefined()
  })

  it('the dead-end alarm for that PR names the update key, not the rerun before it or a later task of another queue', () => {
    const tasks: Task[] = [
      { task_key: `${PLAIN}:act-${CI_RERUN_ACTION}`, queue: 'update', pr: PR, head: HEAD, state: 'completed' },
      { task_key: PLAIN, queue: 'update', pr: PR, head: HEAD, state: 'completed' },
      { task_key: `witness:2309:${PR}:${HEAD}`, queue: 'witness', pr: PR, head: HEAD, state: 'completed' },
    ]
    expect(requeuableKeyOf(tasks, { movers: ['update'], pr: PR, head: HEAD }, notLive)).toBe(PLAIN)
  })
})
