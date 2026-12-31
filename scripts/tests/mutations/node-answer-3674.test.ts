/* eslint-disable test/prefer-lowercase-title -- card #3674 asks each title to be the id of its mutation */
import type { StreamBlock } from '../../nodes/answer/stream-edits.js'
import { expect, it } from 'vitest'
import { RoundTimer } from '../../nodes/answer/round-timer.js'
import { streamLineOf } from '../../nodes/answer/stream-edits.js'

const GATE = 'pnpm run quality'
const CALL = 'shell-call'
const FIRST_SECONDS = 5
const SECOND_SECONDS = 3
const STARTED_LINE = { type: 'assistant', message: { content: [{ type: 'tool_use', id: CALL, name: 'Bash', input: { command: GATE } }] } }
const ENDED_LINE = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: CALL, is_error: true, content: 'red' }] } }

function timedRound(): { timer: RoundTimer, say: (type: string, block: StreamBlock) => void, wait: (seconds: number) => void } {
  let now = 1000
  const timer = new RoundTimer(() => now, [GATE])
  return {
    timer,
    say: (type, block) => timer.line(JSON.stringify({ type, message: { content: [block] } })),
    wait: (seconds) => {
      now += seconds * 1000
    },
  }
}

function startedLine(): unknown {
  return JSON.parse(streamLineOf({ id: CALL, command: GATE, ended: null }))
}

it('Mb1f81c0a1f9ea41734ba78c44334a8ec696baa3ae6a83122dae78938ae24d3e2', () => {
  const { timer, say, wait } = timedRound()
  for (const seconds of [FIRST_SECONDS, SECOND_SECONDS]) {
    say('assistant', { type: 'tool_use', id: CALL, name: 'Bash', input: { command: GATE } })
    wait(seconds)
    say('user', { type: 'tool_result', tool_use_id: CALL, is_error: false, content: 'done' })
  }
  expect(timer.steps().gate).toBe(FIRST_SECONDS + SECOND_SECONDS)
})

it('M35163b19ad031cf27d5dd37e9179740b5db1c03053fbf28224710ce2f5500152', () => {
  const { timer, wait } = timedRound()
  timer.pushing(() => wait(FIRST_SECONDS))
  timer.pushing(() => wait(SECOND_SECONDS))
  expect(timer.steps().push).toBe(FIRST_SECONDS + SECOND_SECONDS)
})

it('Mda7a9d62b24cab3718812519925cf549938bd5820f8b6263c4ea7c184a5ca3f9', () => {
  const { timer } = timedRound()
  timer.pushing(() => 'pushed')
  expect(timer.steps().push).toBe(0)
})

it('M4effed522ea451ffe7c2b532f9308b21e0713c8d1b726066dafdf23d2191d5e9', () => {
  expect(timedRound().timer.steps()).toMatchObject({ spawn: null, first_turn: null })
})

it('M9a6e6a063729f7b93814ade35b1c198455ec8d5b1fcddfbab5003b0a924c8206', () => {
  const { timer } = timedRound()
  timer.spawning()
  expect(timer.steps().spawn).toBeNull()
})

it('Mb1c20bfc2ca0149713c0887deb60e0a14397bf95d1da8a866f91c5a4d30c7506', () => {
  const { timer, wait } = timedRound()
  timer.pushing(() => wait(FIRST_SECONDS))
  expect(timer.steps().push).toBe(FIRST_SECONDS)
})

it('M260992b7a618d84974955573c96c860aa1fce35e966dc98cdd511c3ad869ebd1', () => {
  expect(startedLine()).toEqual(STARTED_LINE)
})

it('Ma683444fb949bac0db5e62f8ecdc9c41d522bc575b4cf62059735583acfcfc69', () => {
  expect(JSON.parse(streamLineOf({ id: CALL, command: GATE, ended: { failed: true, output: 'red' } }))).toEqual(ENDED_LINE)
})

it('Mb2c3a92ba4efde92afc0a402b1d3c7c86b9f6444664ed477979c0949c44c3616', () => {
  expect(startedLine()).toEqual(STARTED_LINE)
})
