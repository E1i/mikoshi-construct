/* eslint-disable test/prefer-lowercase-title -- card #3656 asks each title to be the id of its mutation */
import type { AgentCost } from '../../../src/commands/cost/claude-code.js'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { labelledAgentCost } from '../../../src/commands/cost/claude-code.js'

const MILLION = 1_000_000
const START = '2026-10-05T08:00:00.000Z'
const TEN_SECONDS_IN = '2026-10-05T08:00:10.000Z'
const THIRTY_SECONDS_IN = '2026-10-05T08:00:30.000Z'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function costOfTranscript(lines: string[]): AgentCost {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ladder-3656-')))
  roots.push(root)
  const transcript = path.join(root, 'agent.jsonl')
  writeFileSync(transcript, `${lines.join('\n')}\n`)
  return labelledAgentCost(new Map([['agent', [transcript]]]), 'agent')!
}

function answer(id: string, model: string, usage: Record<string, number>): string {
  return JSON.stringify({ message: { id, role: 'assistant', model, usage } })
}

function dollarsFor(model: string, usage: Record<string, number>): number | null {
  return costOfTranscript([answer('m', model, usage)]).dollars
}

function secondsBetween(timestamps: unknown[]): number | null {
  return costOfTranscript(timestamps.map(timestamp => JSON.stringify({ timestamp }))).seconds
}

it('Mf4d497632dd73e817ed7aae585bf6beb717f98f3890cefb103e47c43b17c9202', () => {
  expect(dollarsFor('claude-fable-5-1', { input_tokens: MILLION })).toBeCloseTo(10)
})

it('M52aa084ff4a2c6a83e00879053af7ed86b40218c0131be501e277914282ddcd6', () => {
  expect(dollarsFor('claude-mythos-5-1', { cache_read_input_tokens: MILLION })).toBeCloseTo(0.25)
})

it('Mdf07c1453b1f4a06408b245570d9c20c6016e3d41079441c7c60f80b48b93814', () => {
  expect(dollarsFor('claude-mythos-5-1', { input_tokens: MILLION })).toBeCloseTo(10)
})

it('M8bbfe9bf137e61fde6137c38fe500fb707cda8fe86084a8ba4ae79c5013bf37f', () => {
  expect(dollarsFor('claude-fable-5', { input_tokens: MILLION })).toBeCloseTo(10)
})

it('M8a9618266ba1ba8c7aa333a7f925ceb4ec6531ac3c9cb25d97b9749cd4cd1f5a', () => {
  expect(dollarsFor('claude-mythos-5', { input_tokens: MILLION })).toBeCloseTo(10)
})

it('M043d9ab90174cd109ac88490aaaac8e667cbe9df745e6fcc589920eea97996fa', () => {
  expect(dollarsFor('claude-opus-5-5', { cache_read_input_tokens: MILLION })).toBeCloseTo(0.2)
})

it('M67ba163c35ba1ff0a05f373a0bdc552538fbc7da7b245313de83a55666794b5e', () => {
  expect(dollarsFor('claude-opus-5-5', { input_tokens: MILLION })).toBeCloseTo(4)
})

it('M351ef92aa3f5f0dd42ecda61d56057b224a5b8f84e7cf6b903d4268f8edd8a91', () => {
  expect(dollarsFor('claude-opus-4-8', { input_tokens: MILLION })).toBeCloseTo(5)
})

it('Mdc1e2bdf2ad848ca838c9085377096f99b3c831ca9bb161e494ff773b5f73c03', () => {
  const counted = answer('counted', 'claude-opus-4-8', { input_tokens: 100 })
  const indented = ` ${answer('indented', 'claude-opus-4-8', { input_tokens: 7 })}`
  expect(costOfTranscript([counted, indented]).tokens).toBe(100)
})

it('Ma6c6eaec716a601a159f55da08de788cd0de49b3e73ccb732813e613ac42e5a0', () => {
  expect(dollarsFor('claude-haiku-5-5', { input_tokens: 60_000, cache_creation_input_tokens: 80_000 })).toBeCloseTo(0.08, 6)
})

it('M1d2cd473f25bfc415df0be82789250b3bdf60ecab7b13498e45854ec8266b4b9', () => {
  expect(secondsBetween([TEN_SECONDS_IN, THIRTY_SECONDS_IN, START])).toBe(30)
})

it('M287c396f67c599a7378fdacfe0521ba7cca5ecc8be1bef650354d87f8c75faf3', () => {
  expect(secondsBetween(['not a date', START, TEN_SECONDS_IN])).toBe(10)
})

it('M6be541fa30bc6c76f3eda77d27d90f6217cb4b9a06c85b91d4fd286c02a9b85b', () => {
  expect(secondsBetween([THIRTY_SECONDS_IN, START, TEN_SECONDS_IN])).toBe(30)
})

it('Mfe1af3b84b4c421708b7c2e71f0d39f44f1acaca0b18841f538819e8e6e53760', () => {
  expect(secondsBetween([2020, START, TEN_SECONDS_IN])).toBe(10)
})

it('M114d4d9095e46336131f21153e9b6c6918cbfcdcb06ad9d79aa1ae3efce5ab80', () => {
  expect(secondsBetween([undefined])).toBeNull()
})
