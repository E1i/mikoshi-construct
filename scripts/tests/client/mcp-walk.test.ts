import type { McpCalls } from '../../cli/mcp-ports.js'
import type { PrOpenedBus, TreePrCliPorts } from '../../nodes/launch/tree-pr-process.js'
import type { ProgramResult } from '../../ports/child-process.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { witnessFieldsLine } from '../../../src/card/witness-fields.js'
import { runMcp } from '../../../src/commands/mcp/index.js'
import { createUi } from '../../../src/ui/console.js'
import { resolveTheme } from '../../../src/ui/theme.js'
import { runCard } from '../../cli/card.js'
import { CHECK_ENTRY, mcpPortsOf } from '../../cli/mcp-ports.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_HELD, CARD_STARTED, PR_OPENED, WINDOW_REQUEST, writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { taskStartsAt } from '../../core/repositories/task-start-repository.js'
import { treePullRequestsOf } from '../../core/repositories/tree-pull-request-repository.js'
import { runTaskStart } from '../../ladder/task-start.js'
import { busPrOpened, runTreePr } from '../../nodes/launch/tree-pr-process.js'
import { openingItsDirectory } from '../bus/bus-fake-dirs.js'
import { busOnFakeStore, TASK_START_FLAGS, taskStartContractOnFakeStore, treePrBusOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { requestFromWindow } from '../bus/window-requests-on.js'

const { appendEvent, openBus } = openingItsDirectory(busOnFakeStore(DatabaseSync, Rejection))
const TASK_STARTS = taskStartsAt(taskStartContractOnFakeStore(Rejection, { contract: BUS_CONTRACT, writtenBeforeHistoryEnds }))
const TREE_PRS = treePullRequestsOf(treePrBusOnFakeStore(DatabaseSync, Rejection))
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })

const [WINDOW_CARD, SHIFT_CARD] = [41, 42] as const
const PR = 901
const ADMITTED_AT = '2026-12-28T08:00:00.000Z'
const NOW = new Date('2026-12-28T09:00:00.000Z')
const SESSION = 'guest-1'
const QUESTION = 'Which of the two names stays?'
const WITNESS = { id: 'W1', run: 'pnpm exec vitest run tests/a.test.ts', test: null, head: 'pass', base: 'fail', proves: 'a holds' } as const

const GREEN: ProgramResult = { exitCode: 0, signal: null, startError: null, runError: null, output: 'gate green\n', errors: '' }

interface World {
  root: string
  repo: string
  bus: string
  checkedIn: string[]
  checkEnds: Partial<ProgramResult>
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=world', '-c', 'user.email=world@example.invalid', ...args], { encoding: 'utf8', stdio: 'pipe' })
}

function cardTextOf(card: number): string {
  return `card: #${card} task-${card} [implement/ghosts/S/cheap/auto] · depends — · blocks —\nbranch: feat/task-${card}\ntouches: docs/x.md\ncontinue: stop\nwho: ${card === SHIFT_CARD ? 'shift' : 'window'}\n\nDo x.\n\n${witnessFieldsLine([WITNESS])}\n`
}

function append(bus: string, type: string, cardId: number, payload: Record<string, unknown>): void {
  const db = openBus(bus)
  appendEvent(db, { ts: ADMITTED_AT, type, actor: 'reducer', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}`, payload, legacy: false })
  db.close()
}

function newWorld(): World {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mcp-walk-')))
  roots.push(root)
  const [origin, repo, bus] = [path.join(root, 'origin.git'), path.join(root, 'main-tree'), path.join(root, 'bus', 'bus.db')]
  mkdirSync(origin)
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  git(root, 'clone', '-q', origin, repo)
  git(repo, 'checkout', '-q', '-b', 'main')
  mkdirSync(path.dirname(path.join(repo, CHECK_ENTRY)), { recursive: true })
  writeFileSync(path.join(repo, CHECK_ENTRY), 'export {}\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'world')
  git(repo, 'push', '-q', 'origin', 'main')
  for (const card of [WINDOW_CARD, SHIFT_CARD])
    append(bus, CARD_ADMITTED, card, { lane: 'lane-1', depends: [], decision: null, contour: null, admission: `intake:${card}` })
  return { root, repo, bus, checkedIn: [], checkEnds: {} }
}

function onTheBus<Answer>(world: World, run: (db: DatabaseSync) => Answer): Answer {
  const db = openBus(world.bus)
  try {
    return run(db)
  }
  finally {
    db.close()
  }
}

function openedOnGitHub(world: World): TreePrCliPorts {
  const shift: PrOpenedBus = { bus: TREE_PRS, busPath: world.bus, pid: 4242, now: () => NOW, err: (line) => {
    throw new Error(line)
  } }
  return {
    card: cardTextOf,
    opened: busPrOpened(shift),
    stopped: (_card, why) => {
      throw new Error(why)
    },
    waited: () => {},
    lastRefusal: () => null,
    returned: () => {},
    resume: () => false,
    git: (_cwd, args) => args[0] === 'rev-list' ? '1\n' : args.includes('--name-status') ? 'M\0docs/x.md\0' : args.includes('--numstat') ? '1\t0\tdocs/x.md\0' : '',
    gh: args => args[1] === 'list' ? '[]' : `https://github.com/o/r/pull/${PR}\n`,
  }
}

function callsOf(world: World): McpCalls {
  const treeOf = (card: number): string => path.join(world.root, `mc-${card}`)
  return {
    cardText: card => [WINDOW_CARD, SHIFT_CARD].includes(card as 41) ? cardTextOf(card) : null,
    holdOf: card => onTheBus(world, db => cardHoldOn(cardBusOnTheFake(db), card)),
    startTask: (branch, line) => runTaskStart([branch, '--card', line], { starts: TASK_STARTS, flags: TASK_START_FLAGS, cwd: world.repo, git: (cwd, args) => git(cwd, ...args), install: () => {}, exists: existsSync, bus: world.bus, now: () => NOW, session: SESSION, treeOf: id => treeOf(Number(id)) }),
    cardContract: (card, say) => runCard({ kind: 'contract', card, contract: 'intake' }, {
      bus: world.bus,
      out: say,
      err: say,
      readings: (_bus, _absent, read) => read({ currentBodyOf: (id: number) => ({ admissionEventId: 1, text: cardTextOf(id), textSha: textSha(cardTextOf(id)), lane: 'lane-1', state: 'queued' }), lastHeartbeat: () => null } as unknown as Parameters<typeof read>[0]),
    }),
    treeOf,
    hasCheck: tree => existsSync(path.join(tree, CHECK_ENTRY)),
    check: (tree) => {
      world.checkedIn.push(tree)
      return { ...GREEN, ...world.checkEnds }
    },
    treePr: (card, tree, say) => runTreePr([String(card), tree], openedOnGitHub(world), say),
    ownerWait: (question, card) => onTheBus(world, db => requestFromWindow(WINDOW_REQUEST_BUS, db, NOW.toISOString(), SESSION, { kind: 'owner.wait', need: 'decision', text: question, ...(card === null ? {} : { card }) })),
  }
}

interface ToolReply {
  isError: boolean
  text: string
}

class PlainMcpClient {
  private readonly input = new PassThrough()
  private readonly output = new PassThrough()
  private readonly lines = this.output.setEncoding('utf8')[Symbol.asyncIterator]() as AsyncIterator<string>
  private readonly server: Promise<number>
  private last = 0

  constructor(world: World) {
    this.server = runMcp(createUi(resolveTheme({ plain: true }), () => {}), mcpPortsOf(callsOf(world)), '0.0.0', { input: this.input, output: this.output, errors: new PassThrough() })
  }

  async request(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.last += 1
    this.input.write(`${JSON.stringify({ jsonrpc: '2.0', id: this.last, method, params })}\n`)
    const { value } = await this.lines.next()
    const reply = JSON.parse(value as string) as { id: number, result: Record<string, unknown> }
    expect(reply.id).toBe(this.last)
    return reply.result
  }

  async tool(name: string, given: Record<string, unknown>): Promise<ToolReply> {
    const { content, isError } = await this.request('tools/call', { name, arguments: given }) as { content: { text: string }[], isError: boolean }
    return { isError, text: content[0]!.text }
  }

  notify(method: string): void {
    this.input.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`)
  }

  async end(): Promise<number> {
    this.input.end()
    return this.server
  }
}

function eventsWritten(world: World): Record<string, unknown>[] {
  const rows = onTheBus(world, db => db.prepare(`SELECT ts, type, actor, card_id, pr, dedupe_key, payload FROM events WHERE type NOT IN (?, ?) ORDER BY id`).all(CARD_ADMITTED, CARD_HELD))
  const withoutTheWorld = (text: string): string => text.replaceAll(world.root, '<root>').replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<uuid>').replaceAll(/\b[0-9a-f]{40}\b/g, '<sha>')
  return rows.map(row => JSON.parse(withoutTheWorld(JSON.stringify(row))) as Record<string, unknown>)
}

describe('a guest walks a card over MCP', () => {
  it('a plain client takes a card, reads its rules, checks it, hands it in and asks, and the bus holds the events the CLI calls write', async () => {
    const [guest, cli] = [newWorld(), newWorld()]
    const client = new PlainMcpClient(guest)
    await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'plain', version: '0' } })
    client.notify('notifications/initialized')

    const taken = await client.tool('take_card', { card: WINDOW_CARD })
    const rules = await client.tool('card_rules', { card: WINDOW_CARD })
    const checked = await client.tool('run_check', { card: WINDOW_CARD })
    const handedIn = await client.tool('hand_in_evidence', { card: WINDOW_CARD })
    const asked = await client.tool('ask_question', { question: QUESTION, card: WINDOW_CARD })

    expect([taken, rules, checked, handedIn, asked].filter(reply => reply.isError)).toEqual([])
    expect(JSON.parse(rules.text)).toMatchObject({ id: WINDOW_CARD, touches: ['docs/x.md'], creates: [], risk: null, witnessFields: [WITNESS] })
    expect({ checked: checked.text, in: guest.checkedIn }).toEqual({ checked: 'gate green', in: [path.join(guest.root, `mc-${WINDOW_CARD}`)] })
    expect(await client.end()).toBe(0)

    const calls = callsOf(cli)
    expect(calls.startTask(`feat/task-${WINDOW_CARD}`, `#${WINDOW_CARD} task-${WINDOW_CARD} [implement/ghosts/S/cheap/auto] · depends — · blocks —`).exitCode).toBe(0)
    expect(calls.treePr(WINDOW_CARD, calls.treeOf(WINDOW_CARD), () => {})).toBe(0)
    calls.ownerWait(QUESTION, WINDOW_CARD)

    const events = eventsWritten(guest)
    expect(events.map(event => event.type)).toEqual([CARD_STARTED, PR_OPENED, WINDOW_REQUEST])
    expect(events).toEqual(eventsWritten(cli))
  })

  it('a card of the shift is refused until it is held, and a refused take writes nothing', async () => {
    const world = newWorld()
    const client = new PlainMcpClient(world)

    const refused = await client.tool('take_card', { card: SHIFT_CARD })
    expect(refused).toEqual({ isError: true, text: expect.stringContaining(`card #${SHIFT_CARD} is the shift's and nobody holds it`) })
    expect({ events: eventsWritten(world), tree: existsSync(path.join(world.root, `mc-${SHIFT_CARD}`)) }).toEqual({ events: [], tree: false })

    append(world.bus, CARD_HELD, SHIFT_CARD, { request: 1, reason: 'a guest takes it' })
    expect(await client.tool('take_card', { card: SHIFT_CARD })).toMatchObject({ isError: false })
    expect(eventsWritten(world)).toMatchObject([{ type: CARD_STARTED, card_id: SHIFT_CARD }])
    await client.end()
  })

  it('the tree of a shift card the bus launched is neither checked nor handed in until the card is held', async () => {
    const world = newWorld()
    const tree = path.join(world.root, `mc-${SHIFT_CARD}`)
    git(world.repo, 'worktree', 'add', '-q', '-b', `feat/task-${SHIFT_CARD}`, tree)
    const client = new PlainMcpClient(world)

    for (const tool of ['run_check', 'hand_in_evidence'])
      expect(await client.tool(tool, { card: SHIFT_CARD }), tool).toEqual({ isError: true, text: expect.stringContaining(`card #${SHIFT_CARD} is the shift's and nobody holds it`) })
    expect({ events: eventsWritten(world), checkedIn: world.checkedIn }).toEqual({ events: [], checkedIn: [] })

    append(world.bus, CARD_HELD, SHIFT_CARD, { request: 1, reason: 'a guest takes it' })
    expect(await client.tool('run_check', { card: SHIFT_CARD })).toEqual({ isError: false, text: 'gate green' })
    expect(await client.tool('hand_in_evidence', { card: SHIFT_CARD })).toMatchObject({ isError: false })
    expect(eventsWritten(world).map(event => event.type)).toEqual([PR_OPENED])
    await client.end()
  })

  it.each([
    ['does not start', { exitCode: null, startError: { code: 'ENOENT', message: 'spawnSync node ENOENT' }, output: '' }, 'the check did not start: spawnSync node ENOENT'],
    ['outgrows its output', { exitCode: null, signal: 'SIGTERM', runError: { code: 'ENOBUFS', message: 'spawnSync node ENOBUFS' }, output: 'half\n' }, 'half\nthe check was cut short: spawnSync node ENOBUFS'],
    ['is killed', { exitCode: null, signal: 'SIGKILL', output: 'half\n' }, 'half\nthe check was ended by SIGKILL'],
    ['is red', { exitCode: 1, output: 'one test is red\n' }, 'one test is red\nthe check ended with exit code 1'],
  ])('a check that %s is an error result with its reason', async (_name, checkEnds, text) => {
    const world = newWorld()
    world.checkEnds = checkEnds
    const client = new PlainMcpClient(world)
    await client.tool('take_card', { card: WINDOW_CARD })

    expect(await client.tool('run_check', { card: WINDOW_CARD })).toEqual({ isError: true, text })
    await client.end()
  })

  it('a card the bus does not know, and a check or evidence with no tree, are refused with the reason', async () => {
    const world = newWorld()
    const client = new PlainMcpClient(world)

    expect(await client.tool('take_card', { card: 77 })).toEqual({ isError: true, text: 'card #77 has no admitted text in the bus; nothing was done' })
    for (const tool of ['run_check', 'hand_in_evidence'])
      expect(await client.tool(tool, { card: WINDOW_CARD }), tool).toEqual({ isError: true, text: expect.stringContaining('take the card first; nothing was done') })
    expect({ events: eventsWritten(world), checkedIn: world.checkedIn }).toEqual({ events: [], checkedIn: [] })
    await client.end()
  })
})
