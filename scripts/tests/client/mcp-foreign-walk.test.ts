import type { World } from './mcp-world.js'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_STARTED, PR_OPENED, WINDOW_REQUEST } from '../../core/events/events.js'
import { BRANCH, CARD, dropWorlds, eventsAfterTheSeed, newWorld, PR, put, QUESTION, RUN_TIMEOUT, tool } from './mcp-world.js'

const HARNESS = 'printf "%s in %s" "$(cat docs/x.md)" "$PWD" && test ! -e red'
const MANIFEST = 'construct.json'
const ATTACH_RECORD = '.construct/attach.json'
const TAKEN = { isError: false, text: expect.any(String) as string }

function initialised(): World {
  return newWorld({ [MANIFEST]: JSON.stringify({ harness: { command: HARNESS } }) })
}

function attached(record: Record<string, unknown>): World {
  const world = newWorld({ 'README.md': 'a foreign repository\n' })
  put(path.join(world.repo, ATTACH_RECORD), JSON.stringify(record))
  return world
}

function pushed(world: World, file: string): string {
  return spawnSync('git', ['-C', world.origin, 'show', `${BRANCH}:${file}`], { encoding: 'utf8' }).stdout
}

function pushedPaths(world: World): string[] {
  return spawnSync('git', ['-C', world.origin, 'diff', '--name-only', 'main', BRANCH], { encoding: 'utf8' }).stdout.trim().split('\n')
}

afterEach(dropWorlds)

describe('a guest walks a card in a repository that is not the factory', () => {
  it.each([
    [MANIFEST, initialised],
    [ATTACH_RECORD, () => attached({ harness: { command: HARNESS }, push: 'bus' })],
  ])('the check is the harness command %s records, run in the tree of the card, and the evidence is a pull request', (_record, newRepository) => {
    const world = newRepository()
    expect(existsSync(path.join(world.repo, 'scripts'))).toBe(false)

    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)
    expect(JSON.parse(tool(world, 'card_rules', { card: CARD }).text)).toMatchObject({ id: CARD })
    put(path.join(world.tree, 'docs/x.md'), 'x\n')
    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: false, text: `x in ${world.tree}` })
    expect(tool(world, 'hand_in_evidence', { card: CARD })).toEqual({ isError: false, text: expect.stringContaining(`PR #${PR}`) })
    expect(tool(world, 'ask_question', { question: QUESTION, card: CARD })).toMatchObject({ isError: false })

    expect(eventsAfterTheSeed(world).map(event => event.type)).toEqual([CARD_STARTED, PR_OPENED, WINDOW_REQUEST])
    expect(pushed(world, 'docs/x.md')).toBe('x\n')
  }, RUN_TIMEOUT)

  it.each([
    ['npm', { 'package-lock.json': '{}\n' }],
    ['yarn', { 'yarn.lock': '\n' }],
    ['no lockfile', {}],
    ['no package.json', { 'package.json': null, 'pyproject.toml': '[project]\n' }],
  ])('in a repository with %s no install runs, and the pull request holds only the work of the card', (_stack, tracked) => {
    const world = newWorld({ ...tracked, [MANIFEST]: JSON.stringify({ harness: { command: HARNESS } }) })

    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)
    put(path.join(world.tree, 'docs/x.md'), 'x\n')
    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: false, text: `x in ${world.tree}` })
    expect(tool(world, 'hand_in_evidence', { card: CARD })).toEqual({ isError: false, text: expect.stringContaining(`PR #${PR}`) })

    expect(existsSync(world.pnpmRan)).toBe(false)
    expect(pushedPaths(world)).toEqual(['docs/x.md'])
  }, RUN_TIMEOUT)

  it('in a repository that uses pnpm the packages of the tree are installed from its lockfile', () => {
    const world = newWorld({ 'pnpm-lock.yaml': '\n' })

    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)

    expect(readFileSync(world.pnpmRan, 'utf8')).toContain(`${world.tree} install --frozen-lockfile`)
  }, RUN_TIMEOUT)

  it('a red harness command is an error result with its exit code', () => {
    const world = initialised()
    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)
    put(path.join(world.tree, 'docs/x.md'), 'x\n')
    put(path.join(world.tree, 'red'), '')

    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: true, text: `x in ${world.tree}\nthe check ended with exit code 1` })
  }, RUN_TIMEOUT)

  it.each([
    ['no record', () => newWorld({})],
    ['an attach record with no harness', () => attached({ harness: 'none' })],
    ['a blank command', () => newWorld({ [MANIFEST]: JSON.stringify({ harness: { command: ' ' } }) })],
  ])('with %s the check is refused and the answer names what is missing', (_name, newRepository) => {
    const world = newRepository()
    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)

    const { isError, text } = tool(world, 'run_check', { card: CARD })

    expect(isError).toBe(true)
    for (const named of ['no harness command is recorded', path.join(world.tree, MANIFEST), path.join(world.repo, ATTACH_RECORD), 'nothing was done'])
      expect(text).toContain(named)
  }, RUN_TIMEOUT)

  it('push policy none is kept: the evidence stays in the tree and the answer says so', () => {
    const world = attached({ harness: { command: HARNESS }, push: 'none' })
    expect(tool(world, 'take_card', { card: CARD })).toEqual(TAKEN)
    put(path.join(world.tree, 'docs/x.md'), 'x\n')

    expect(tool(world, 'hand_in_evidence', { card: CARD })).toEqual({ isError: false, text: expect.stringContaining('push policy none') })
    expect(eventsAfterTheSeed(world).map(event => event.type)).toEqual([CARD_STARTED])
    expect(pushed(world, 'docs/x.md')).toBe('')
  }, RUN_TIMEOUT)
})
