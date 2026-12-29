import type { GateRun } from '../../ci/gate-runs.js'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GATE_RUN_SPOOL, gateRunEvent, greenGateOn, leftAtContextLine, verdictOfCode, workingTreeHash } from '../../ci/gate-runs.js'
import { startOverheadOf } from '../../ports/client/claude/adapter.js'
import { measuredOr } from '../../ports/client/contract.js'
import { cardLineIn, EDDIES_CONFIG_FILE } from '../../ports/eddies-config.js'
import { startContextOver } from '../../ports/prompt-size.js'

const GIT_IDENTITY = ['-c', 'user.name=green-gate', '-c', 'user.email=green-gate@example.invalid', '-c', 'commit.gpgsign=false']
const CARD = 2564
const AT = '2026-12-01T10:00:00.000Z'
const NO_BUS = (): unknown[] => []

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...GIT_IDENTITY, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

function cardTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'green-gate-'))
  roots.push(root)
  writeFileSync(path.join(root, '.gitignore'), '.construct/\n')
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1\n')
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 2\n')
  writeFileSync(path.join(root, 'b.ts'), 'export const b = 1\n')
  return root
}

function gateRun(tree: string | null, code: number): GateRun {
  return { source: 'prepush', mode: 'layered', reason: 'the layers the change reaches', seconds: 900, round: 'f'.repeat(40), card: CARD, moduleFiles: false, tests: 12, tree, verdict: verdictOfCode(code) }
}

function bus(...runs: GateRun[]): () => unknown[] {
  return () => runs.map(run => gateRunEvent(run, AT).payload)
}

function spool(root: string, run: GateRun): void {
  mkdirSync(path.join(root, '.construct'), { recursive: true })
  appendFileSync(path.join(root, GATE_RUN_SPOOL), `${JSON.stringify(gateRunEvent(run, AT))}\n`)
}

function tokensOfTurn(input: number): string {
  return [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'x'.repeat(300) } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [], usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }),
  ].join('\n')
}

describe('the start context is measured before the spawn', () => {
  it('an answer or launch session whose start prompt is already past the context warn line of its card is not spawned', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'start-line-'))
    roots.push(root)
    mkdirSync(path.dirname(path.join(root, EDDIES_CONFIG_FILE)), { recursive: true })
    writeFileSync(path.join(root, EDDIES_CONFIG_FILE), JSON.stringify({ cardContextLine: 150_000, cardContextLineBySize: { M: 1_000 } }))
    const line = cardLineIn(root, 'M')
    expect(line).toEqual({ line: 1_000, key: 'cardContextLineBySize.M' })
    expect(startContextOver('x'.repeat(3_000), line!.line)).toBe(1_000)
    expect(startContextOver('x'.repeat(2_997), line!.line)).toBeNull()
    const overhead = measuredOr(startOverheadOf(tokensOfTurn(700)), 0)
    expect(overhead).toBe(600)
    expect(startContextOver('x'.repeat(1_200), line!.line, overhead)).toBe(1_000)
    expect(startContextOver('x'.repeat(1_200), cardLineIn(root, 'L')!.line, overhead)).toBeNull()
    expect(startContextOver('x'.repeat(10_000_000), null)).toBeNull()
  })
})

describe('a green gate is recorded by tree hash and reused by any node', () => {
  it('a green prepush recorded on the current tree hash lets a launch, answer or continuation node push without running the gate again', () => {
    const root = cardTree()
    const tree = workingTreeHash(root)
    expect(tree).toMatch(/^[0-9a-f]{40}$/)
    expect(greenGateOn(root, NO_BUS)).toBeNull()

    expect(greenGateOn(root, bus(gateRun(tree, 1)))).toBeNull()
    expect(greenGateOn(root, bus(gateRun(tree, 2)))).toBeNull()
    expect(greenGateOn(root, bus(gateRun(tree, 1), gateRun(tree, 0)))).toBe(tree)

    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'the node commits the tree')
    expect(workingTreeHash(root)).toBe(tree)
    expect(greenGateOn(root, bus(gateRun(tree, 0)))).toBe(tree)

    writeFileSync(path.join(root, 'b.ts'), 'export const b = 2\n')
    expect(greenGateOn(root, bus(gateRun(tree, 0)))).toBeNull()
    expect(greenGateOn(root, bus(gateRun(workingTreeHash(root), 0)))).toBe(workingTreeHash(root))
    expect(greenGateOn(root, () => {
      throw new Error('the bus cannot be read')
    })).toBeNull()
  })

  it('the tree hash is read from content: an unchanged tree hashes the same every time, and a same-size rewrite right after the commit changes it', () => {
    for (let round = 0; round < 5; round++) {
      const root = cardTree()
      git(root, 'add', '-A')
      git(root, 'commit', '-q', '-m', 'the node commits the tree')
      const tree = workingTreeHash(root)
      expect(workingTreeHash(root)).toBe(tree)
      writeFileSync(path.join(root, 'a.ts'), 'export const a = 3\n')
      const rewritten = workingTreeHash(root)
      expect(rewritten).not.toBe(tree)
      expect(greenGateOn(root, bus(gateRun(tree, 0)))).toBeNull()
      expect(greenGateOn(root, bus(gateRun(rewritten, 0)))).toBe(rewritten)
    }
  })

  it('a green line in the tree\'s own spool is no green gate until the node has drained it into the bus', () => {
    const root = cardTree()
    spool(root, gateRun(workingTreeHash(root), 0))
    expect(greenGateOn(root, NO_BUS)).toBeNull()
  })
})

describe('a context-warn stop never lands between a green gate and its push', () => {
  it('a session that stopped at the context warn after a green gate on its tree is pushed by the node, not left for a continuation', () => {
    const root = cardTree()
    const recorded = bus(gateRun(workingTreeHash(root), 0))
    expect(leftAtContextLine(true, greenGateOn(root, recorded) !== null)).toBe(false)
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 3\n')
    expect(leftAtContextLine(true, greenGateOn(root, recorded) !== null)).toBe(true)
    expect(leftAtContextLine(false, false)).toBe(false)
  })
})
