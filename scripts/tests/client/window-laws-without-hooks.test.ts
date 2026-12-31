import type { ClientAdapter, SessionReading, SessionSpec } from '../../ports/client/contract.js'
import type { ExitReadings } from '../../window/eddies-measure.js'
import type { RecordedTurn, TurnAsk, TurnLoopDeps } from '../../window/turn.js'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTurnJournal } from '../../../src/commands/cost/turns.js'
import { WINDOW_REQUEST } from '../../core/events/events.js'
import { HANDOFF_DIR_VARIABLE } from '../../core/layout/handoff-dir.js'
import { windowTurnPolicy } from '../../policy/role-contract.js'
import { codexAdapter, HOME_VARIABLE } from '../../ports/client/codex/adapter.js'
import { EDDIES_CONFIG_FILE } from '../../ports/eddies-config.js'
import { CARD_VARIABLE, clientInvocation, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE } from '../../ports/session.js'
import { UNREAD } from '../../window/eddies-measure.js'
import { PACKAGE_COMMANDS } from '../../window/loop.js'
import { misaddressedPromptRefusal } from '../../window/tab.js'
import { appendTurnLine, turnLineOf, TurnUsages } from '../../window/turn-line.js'
import { turnSessionIn, TurnSessionNote } from '../../window/turn-session.js'
import { HANDOFF_ALONE, NO_CORE, ownerLineReason, roleTextsHere, TurnLoop, windowServer } from '../../window/turn.js'
import { unlinkedTextUnder } from '../../window/window-fence.js'
import { signerOfTheLoop, signerOfTheLoopIn } from '../../window/window-requests.js'
import { fakeClient } from './fake-client.js'
import { handoffDraft } from './handoff-draft.js'
import { CARD, dropWorlds, eventsAfterTheSeed, newWorld, put, run, RUN_TIMEOUT } from './mcp-world.js'

const hookless: ClientAdapter = { ...fakeClient, windowTurns: { resumes: true, subagents: false } }
const LOOP = { [WINDOW_VARIABLE]: WINDOW_MARK, [LOOP_PID_VARIABLE]: '4242' }
const REVIEW_TEXT = '.claude/agents/review.md'
const LINE = 1000
const MEASURED_SESSION = '01a20e60-f504-7c70-b3ea-b83dadef0893'
const MEASURED_CONTEXT = 13_762
const READING: SessionReading = { end: 'completed', failure: null, usage: { input: 10, cached: 20, cacheWrite: 0, output: 5, reasoning: 0 }, costUsd: null, turns: null, durationMs: null, model: null, denials: null, toolUses: [], journal: 'unreadable', lastSteps: null, contextTokens: 7, clientSession: null, resultText: null, reportedUsage: null }

let checkout = ''

beforeEach(() => {
  checkout = realpathSync(mkdtempSync(path.join(tmpdir(), 'window-laws-')))
  mkdirSync(path.join(checkout, path.dirname(REVIEW_TEXT)), { recursive: true })
  writeFileSync(path.join(checkout, REVIEW_TEXT), 'review by the first text')
})

afterEach(() => {
  dropWorlds()
  rmSync(checkout, { recursive: true, force: true })
})

interface Window {
  asked: TurnAsk[]
  said: string[]
  recorded: RecordedTurn[]
}

interface Turns {
  core?: string | null
  typed?: string[][]
  writesHandoff?: (turn: number) => boolean
  readings?: (turn: number) => Partial<ExitReadings>
  afterTurn?: (turn: number) => void
}

async function windowOf({ core = 'the core text', typed = [], writesHandoff = () => true, readings = () => ({ context: 1 }), afterTurn = () => {} }: Turns): Promise<Window> {
  const window: Window = { asked: [], said: [], recorded: [] }
  let [mtime, polls] = [1, 0]
  const lines = [...typed]
  const deps: TurnLoopDeps = {
    status: () => 'CONTINUE',
    handoffMtime: () => mtime,
    handoffText: () => `the handoff ${mtime}`,
    handoffFile: '/h/miko.md',
    commands: PACKAGE_COMMANDS,
    coreText: () => core,
    roleText: () => 'the window role',
    roles: () => roleTextsHere(hookless, unlinkedTextUnder(checkout)),
    resumes: hookless.windowTurns!.resumes,
    subagents: hookless.windowTurns!.subagents,
    misaddressed: line => misaddressedPromptRefusal(line, LOOP, checkout),
    recordTurn: turn => void window.recorded.push(turn),
    readings: () => ({ ...UNREAD, contextWarn: LINE, ...readings(window.asked.length) }),
    nextMove: () => ({ kind: 'wait' }) as ReturnType<TurnLoopDeps['nextMove']>,
    busMark: () => 0,
    actedSince: () => true,
    wake: () => undefined,
    beat: () => {},
    ownerLines: () => {
      polls++
      return window.asked.length === 0 ? [] : lines.shift() ?? []
    },
    exitAsked: () => false,
    turn: async (ask, named) => {
      const session = ask.session ?? `session-${window.asked.length + 1}`
      window.asked.push(ask)
      await named(session)
      if (writesHandoff(window.asked.length))
        mtime++
      afterTurn(window.asked.length)
      return { kind: 'ended', session, cut: null, reading: READING }
    },
    doubleCtrlC: () => polls > typed.length + 3,
    now: () => new Date('2026-12-31T00:00:00.000Z'),
    say: line => void window.said.push(line),
    ended: () => {},
    pollMs: 1,
  }
  await new TurnLoop(deps).run()
  return window
}

describe('the laws of the window on a client with no hooks', () => {
  it('no turn starts without the core text', async () => {
    const { asked, said } = await windowOf({ core: null })
    expect(asked).toEqual([])
    expect(said).toEqual([NO_CORE])
  })

  it('past the context line the next work starts in a new session', async () => {
    const { asked } = await windowOf({ typed: [['go on']], readings: () => ({ context: LINE }) })
    expect(asked.map(({ session }) => session)).toEqual([null, null])
  })

  it('a turn past the line with no new handoff is asked for the handoff alone, in its own session, before any typed work', async () => {
    const { asked } = await windowOf({ typed: [['new work']], readings: () => ({ context: LINE }), writesHandoff: turn => turn !== 1 })
    expect(asked.map(({ session }) => session)).toEqual([null, 'session-1', null])
    expect(asked[1]!.prompt).toContain(HANDOFF_ALONE)
    expect(asked[1]!.prompt).not.toContain('new work\n')
    expect(asked[2]!.prompt).toContain(ownerLineReason('new work'))
  })

  it('under the line a turn with no new handoff is not asked for it alone', async () => {
    const { asked } = await windowOf({ typed: [['go on']], writesHandoff: turn => turn !== 1 })
    expect(asked.map(({ session }) => session)).toEqual([null, 'session-1'])
    expect(asked[1]!.prompt).not.toContain(HANDOFF_ALONE)
  })

  it('a changed role text starts a new session, and an unchanged one resumes', async () => {
    const change = (): void => writeFileSync(path.join(checkout, REVIEW_TEXT), 'review by the second text')
    const changed = await windowOf({ typed: [['go on']], afterTurn: change })
    const same = await windowOf({ typed: [['go on']] })
    expect(changed.asked.map(({ session }) => session)).toEqual([null, null])
    expect(changed.said.join('\n')).toContain('role text changed')
    expect(same.asked.map(({ session }) => session)).toEqual([null, 'session-1'])
  })

  it('a typed prompt addressed to the window of another repository starts no turn and says where it belongs', async () => {
    const { asked, said } = await windowOf({ typed: [['read ~/.construct/acme--other/handoff/miko.md and go on']] })
    expect(asked).toHaveLength(1)
    expect(said.join('\n')).toContain('this prompt is addressed to the window of')
  })

  it('the prompt names each role text that is there with its time, copies none, and says what to do with no subagent', async () => {
    const { asked: [first] } = await windowOf({})
    expect(first!.prompt).toContain(`- ${REVIEW_TEXT}: read it before you review`)
    expect(first!.prompt).toContain('This client starts no subagent')
    for (const absent of ['review by the first text', '.claude/agents/scan.md'])
      expect(first!.prompt).not.toContain(absent)
    expect(first!.prompt).toContain('Run no command that prints the environment')
    expect(first!.prompt).toContain('update main (pnpm miko:pull)')
  })
})

describe('the journal line of a turn', () => {
  it('holds what the turn itself spent, and construct cost reads it', async () => {
    const { recorded: [turn] } = await windowOf({})
    const usages = new TurnUsages(true)
    const total = { input: 25, cached: 20, cacheWrite: 0, output: 9, reasoning: 0 }
    for (const usage of [turn!.reading.usage, total, null])
      appendTurnLine(checkout, turnLineOf({ session: turn!.session, startedAt: turn!.startedAt, endedAt: turn!.startedAt, end: 'completed' }, usages.ofTheTurn(turn!.session, usage), READING))
    expect(readTurnJournal(checkout)).toMatchObject({ status: 'recorded', turns: 3, sessions: 1, unmeasured: 1, malformed: [], main: { input: 25, cacheRead: 20, output: 9 } })
    expect(new TurnUsages(false).ofTheTurn('s', total)).toBe(total)
  })

  it('is written through no link a turn planted', () => {
    const line = turnLineOf({ session: 's', startedAt: new Date(0), endedAt: new Date(0), end: 'completed' }, null, READING)
    const victim = path.join(checkout, 'victim')
    writeFileSync(victim, 'untouched')
    mkdirSync(path.join(checkout, '.construct'))
    symlinkSync(victim, path.join(checkout, '.construct', 'turns.jsonl'))
    expect(() => appendTurnLine(checkout, line)).toThrow('is a link or no regular file')
    rmSync(path.join(checkout, '.construct'), { recursive: true })
    symlinkSync(path.join(checkout, path.dirname(REVIEW_TEXT)), path.join(checkout, '.construct'))
    expect(() => appendTurnLine(checkout, line)).toThrow('stands behind a link')
    expect(readFileSync(victim, 'utf8')).toBe('untouched')
  })
})

describe('the note of the session a turn runs in', () => {
  it('names the session the loop holds, and nothing before a new one is named', () => {
    const said: string[] = []
    const note = new TurnSessionNote(checkout, { client: 'a-client', checkout }, line => said.push(line), 4242)
    const read = (): ReturnType<typeof turnSessionIn> => turnSessionIn(note.envOf({}))
    expect(read()).toBeNull()
    note.hold('first')
    expect(read()).toEqual({ client: 'a-client', checkout, session: 'first' })
    note.hold(null)
    expect(read()).toBeNull()
    expect(turnSessionIn({})).toBeNull()
    writeFileSync(note.file, '{"client":"a-client"}')
    expect(read()).toBeNull()
    expect(said).toEqual([])
  })

  it('is written through no link a turn planted, and a note that cannot be written is said and ends no turn', () => {
    const said: string[] = []
    const note = new TurnSessionNote(checkout, { client: 'a-client', checkout }, line => said.push(line), 4242)
    const victim = put(path.join(checkout, 'victim'), 'untouched')
    symlinkSync(victim, note.file)
    note.hold('first')
    expect(readFileSync(victim, 'utf8')).toBe('untouched')
    rmSync(note.file)
    mkdirSync(note.file)
    note.hold('second')
    expect(said).toEqual([expect.stringContaining('was not noted')])
  })
})

describe('the server of a window turn', () => {
  const spec = (over: Partial<SessionSpec> = {}): SessionSpec => ({ kind: 'start', role: 'window', session: 's', cwd: checkout, prompt: 'p', addDirs: [], pick: { model: null }, policy: windowTurnPolicy(), server: windowServer({ ...LOOP, CONSTRUCT_HANDOFF_DIR: '/h', GH_TOKEN: 'a-token', OTHER: 'x' }), ...over })

  it('is the one server Codex gets, with the marks of the loop and no other variable', () => {
    const invocation = codexAdapter.invocation(spec())
    const args = 'kind' in invocation ? [] : invocation.args
    expect(args.filter(word => word.startsWith('mcp_servers.')).map(word => word.split('=')[0])).toEqual(['mcp_servers.construct.command', 'mcp_servers.construct.args', 'mcp_servers.construct.env'])
    expect(args.find(word => word.startsWith('mcp_servers.construct.args'))).toMatch(/intake-root\.(?:ts|js)","mcp"\]$/)
    const env = args.find(word => word.startsWith('mcp_servers.construct.env'))!
    expect(env).toContain(`"${LOOP_PID_VARIABLE}" = "4242"`)
    expect(env).toContain('"CONSTRUCT_HANDOFF_DIR" = "/h"')
    expect(env).toContain(`"${HOME_VARIABLE}" = ${JSON.stringify('kind' in invocation ? '' : invocation.env[HOME_VARIABLE])}`)
    expect(env).not.toMatch(/a-token|OTHER/)
  })

  it('is given to no client without window turns and to no other form of a session', () => {
    expect(clientInvocation(hookless, spec()).command).toBe(fakeClient.id)
    expect(() => clientInvocation({ ...fakeClient, windowTurns: undefined }, spec())).toThrow('only in a window turn')
    expect(() => clientInvocation(hookless, spec({ policy: { ...windowTurnPolicy(), form: 'card' } }))).toThrow('only in a window turn')
  })
})

describe('the tools of the window', () => {
  const GUEST_TOOLS = ['take_card', 'card_rules', 'run_check', 'hand_in_evidence', 'ask_question']
  const WINDOW_TOOLS = ['bus_request', 'write_handoff', 'read_board']

  interface Result { tools?: { name: string }[], isError?: boolean, content?: { text: string }[] }

  function answers(world: ReturnType<typeof newWorld>, marks: NodeJS.ProcessEnv, calls: readonly [string, object][]): { result?: Result, error?: { message: string } }[] {
    const lines = [{ method: 'tools/list', params: {} }, ...calls.map(([name, given]) => ({ method: 'tools/call', params: { name, arguments: given } }))]
    const { stdout, stderr, status } = run({ ...world, env: { ...world.env, ...marks } }, 'scripts/cli/intake-root.ts', ['mcp'], lines.map((line, id) => `${JSON.stringify({ jsonrpc: '2.0', id, ...line })}\n`).join(''))
    expect(status, stderr).toBe(0)
    return stdout.trim().split('\n').map(line => JSON.parse(line) as { result?: Result, error?: { message: string } })
  }

  it('are offered to a session the loop started, and each is the call of its command with its refusals', () => {
    const world = newWorld({})
    const handoffDir = path.join(world.root, 'handoff')
    const draft = put(path.join(world.root, 'draft.md'), handoffDraft(CARD))
    const [list, held, owner, unknown, written, missing, board] = answers(world, { ...LOOP, [HANDOFF_DIR_VARIABLE]: handoffDir }, [
      ['bus_request', { words: ['hold', '--card', String(CARD), '--reason', 'the window holds it'] }],
      ['bus_request', { words: ['amend', '--card', String(CARD), '--owner-words', 'the owner allows it'] }],
      ['bus_request', { words: ['--nothing'] }],
      ['write_handoff', { draft }],
      ['write_handoff', { draft: path.join(world.root, 'no-draft.md') }],
      ['read_board', {}],
    ])
    const textOf = (answer: typeof held): string => answer!.result!.content![0]!.text

    expect(list!.result!.tools!.map(({ name }) => name)).toEqual([...GUEST_TOOLS, ...WINDOW_TOOLS])
    expect([held, owner, unknown, missing, board].map(answer => answer!.result!.isError)).toEqual([false, true, true, true, false])
    expect(textOf(owner)).toContain('never carries the owner\'s word')
    expect(textOf(unknown)).toContain('usage:')
    expect(textOf(missing)).toContain('no draft at')
    expect(textOf(board)).not.toBe('')
    expect(written!.result!.isError, textOf(written)).toBe(false)
    expect(readFileSync(path.join(handoffDir, 'miko.md'), 'utf8')).toContain('STATUS: CONTINUE')
    const requests = eventsAfterTheSeed(world).filter(({ type }) => type === WINDOW_REQUEST) as unknown as { actor: string, payload: object }[]
    expect(requests).toEqual([expect.objectContaining({ actor: expect.stringContaining(signerOfTheLoop(4242)) as string, payload: { kind: 'hold', card: CARD, reason: 'the window holds it' } })])
  }, RUN_TIMEOUT)

  it('a handoff written through the tool names the stop of the session the loop holds, as its own client measures it', () => {
    const world = newWorld({})
    const [handoffDir, clientHome] = ['handoff', 'client-home'].map(name => path.join(world.root, name)) as [string, string]
    const draft = put(path.join(world.root, 'draft.md'), handoffDraft(CARD))
    put(path.join(clientHome, 'sessions', `rollout-2026-11-24-${MEASURED_SESSION}.jsonl`), readFileSync(path.join(import.meta.dirname, 'fixtures', 'codex-token-count.jsonl'), 'utf8'))
    mkdirSync(handoffDir)
    const said: string[] = []
    const note = new TurnSessionNote(handoffDir, { client: codexAdapter.id, checkout: world.repo }, line => said.push(line), 4242)
    const env = note.envOf({ ...LOOP, [HANDOFF_DIR_VARIABLE]: handoffDir, [HOME_VARIABLE]: clientHome })
    const stopAtLine = (windowContextLine: number): string[] => {
      put(path.join(world.repo, EDDIES_CONFIG_FILE), JSON.stringify({ contextLimit: 250_000, windowContextLine, warnRatio: 1 }))
      const [, written] = answers(world, env, [['write_handoff', { draft }]])
      expect(written!.result!.isError, written!.result!.content![0]!.text).toBe(false)
      return readFileSync(path.join(handoffDir, 'miko.md'), 'utf8').split('\n').filter(line => /^stop reason:|^## STOP/.test(line)).map(line => line.replace(/^## STOP.*, boundary/, 'boundary'))
    }
    note.hold(MEASURED_SESSION)
    expect(stopAtLine(MEASURED_CONTEXT + 1)).toEqual(['boundary: none', 'stop reason: none'])
    expect(stopAtLine(MEASURED_CONTEXT)).toEqual(['boundary: context', `stop reason: context (${MEASURED_CONTEXT}/${MEASURED_CONTEXT} tokens, unknown/unknown spend)`])
    expect(said).toEqual([])
  }, RUN_TIMEOUT)

  it('are not there for a guest, who sees the five tools of today', () => {
    const world = newWorld({})
    const [list, refused] = answers(world, {}, [['bus_request', { words: ['mode', '--set', 'run'] }]])
    expect(list!.result!.tools!.map(({ name }) => name)).toEqual(GUEST_TOOLS)
    expect(refused!.error!.message).toBe('unknown tool: bus_request')
    expect(eventsAfterTheSeed(world)).toEqual([])
  }, RUN_TIMEOUT)

  it('only the mark of the loop together with its pid signs a request, and never in a card session', () => {
    expect(signerOfTheLoopIn(LOOP)).toBe(signerOfTheLoop(4242))
    for (const env of [{}, { [WINDOW_VARIABLE]: 'tab' }, { [LOOP_PID_VARIABLE]: '4242' }, { [WINDOW_VARIABLE]: WINDOW_MARK }, { ...LOOP, [LOOP_PID_VARIABLE]: 'x' }, { ...LOOP, [CARD_VARIABLE]: '7' }])
      expect(signerOfTheLoopIn(env as NodeJS.ProcessEnv), JSON.stringify(env)).toBeNull()
  })
})
