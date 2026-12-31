/* eslint-disable test/prefer-lowercase-title -- card #3657 asks each title to be the id of its mutation */
import type { AgentCost } from '../../../src/commands/cost/claude-code.js'
import type { EddiesSummary } from '../../../src/commands/cost/eddies.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { labelledAgentCost, readAgentRecord } from '../../../src/commands/cost/claude-code.js'
import { EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR, readEddies } from '../../../src/commands/cost/eddies.js'

const MODEL = 'claude-opus-4-8'
const NOT_AN_OBJECT = [{ line: 1, reason: 'not a JSON object' }]
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function fileWith(relative: string, text: string): { root: string, file: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ladder-3657-')))
  roots.push(root)
  const file = path.join(root, relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return { root, file }
}

function transcriptOf(lines: object[]): string {
  return fileWith('agent.jsonl', lines.map(line => `${JSON.stringify(line)}\n`).join('')).file
}

function costOf(transcript: string): AgentCost {
  return labelledAgentCost(new Map([['agent', [transcript]]]), 'agent')!
}

function answer(usage: Record<string, number>, role = 'assistant'): { message: object } {
  return { message: { role, model: MODEL, usage } }
}

function modelsOf(usage: Record<string, number>): AgentCost['models'] {
  return costOf(transcriptOf([answer(usage)])).models
}

function expectOnlyTheAssistantCounted(): void {
  const transcript = transcriptOf([answer({ input_tokens: 100 }), answer({ input_tokens: 7 }, 'user')])
  expect(costOf(transcript).tokens).toBe(100)
  expect(readAgentRecord(transcript).usage).toMatchObject({ calls: 1, input: 100 })
}

function eddiesWithJournal(line: string): EddiesSummary {
  return readEddies(fileWith(EDDIES_JOURNAL_FILE, `${line}\n`).root)
}

function eddiesWithState(state: object): EddiesSummary {
  return readEddies(fileWith(path.join(EDDIES_STATE_DIR, 'session.json'), JSON.stringify(state)).root)
}

it('Mbe4c659fdfa28de7364631ec5b0a99644977dc93244fa5d1ddf6e2942ed46269', () => {
  const lines = [{ requestId: 'first', ...answer({ input_tokens: 100 }) }, { requestId: 'second', ...answer({ input_tokens: 7 }) }]
  expect(costOf(transcriptOf(lines)).tokens).toBe(107)
})

it('M5be9420f0dc36af8981193366321cd6d5bea8ce409f84347dadebe04f144de5d', () => {
  expect(costOf(transcriptOf([answer({ input_tokens: 100 }), answer({ input_tokens: 7 })])).tokens).toBe(107)
})

it('Mb632b1d83f444de09b5fc4177e74059254590b1fe067cedf2cbe3fdee12e8177', () => {
  expectOnlyTheAssistantCounted()
})

it('Me28d9d31485e6b3cf28a65b2c0a243e90cd3c39fc6599e38816c433448e96852', () => {
  expectOnlyTheAssistantCounted()
})

it('M104b3034f148b8144c4450002c6c2a01c2e3e44e17dea585e4e695a86383b81e', () => {
  expect(modelsOf({ input_tokens: 100 })).toMatchObject([{ input: 100, cacheRead: 0 }])
})

it('M74d601662a48ce820d35e9b42bf76aa9e9c79a416ed32096f33e86c327d6f146', () => {
  expect(modelsOf({ input_tokens: 100 })).toMatchObject([{ input: 100, output: 0 }])
})

it('M831d050673975662ddd24a79cca1ef46da73685e3b32d4e4f1c81c41e30f7bf1', () => {
  expect(modelsOf({ output_tokens: 100 })).toMatchObject([{ input: 0, output: 100 }])
})

it('M2e40b1b6d2417ed2323b38de0c9b402200e2980114769e60dfcd6fde42504541', () => {
  expect(modelsOf({ output_tokens: 1 })).toMatchObject([{ model: MODEL, output: 1 }])
})

it('M69f96c7ae2bc29a59bc74f87c0a9e7a522d2b0144ea07de3c98910198c39568f', () => {
  expect(eddiesWithJournal('[1]')).toMatchObject({ malformed: NOT_AN_OBJECT })
})

it('M6a58acf4f8cfe31755ae09ff28b187d46e05bb3d179f16472ca16d41b3e3e84c', () => {
  expect(eddiesWithJournal('[1]')).toMatchObject({ malformed: NOT_AN_OBJECT })
})

it('Md29ea76a6f17a7d7eba3d9c9942c21a197f0a7e59e998535662e11f06e332499', () => {
  expect(eddiesWithJournal('5')).toMatchObject({ malformed: NOT_AN_OBJECT })
})

it('Me61d45c5d199934cf5e99c323fcdd03fcd64d2d4a88544c5ebe9ed49821c05c5', () => {
  const line = { v: 1, level: 'session-spend', event: 'budget-warn', session_id: 's', spent: -1, limit: 10, at: '2026-10-05T08:00:00.000Z' }
  expect(eddiesWithJournal(JSON.stringify(line))).toMatchObject({ sessions: [], malformed: [{ line: 1, reason: 'spent or limit is not a number' }] })
})

it('Mc77d890381e73f6f0d6d1a9e185755a8e698d0a65ed27c601fef7f955e8dddbb', () => {
  const state = { anonymous: { input: 1, cacheWrite: 2, cacheRead: 3 }, requests: [{ input: 1 }] }
  expect(eddiesWithState(state)).toMatchObject({ measured: null, unreadStates: 1 })
})
