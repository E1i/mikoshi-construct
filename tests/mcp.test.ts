import type { McpPorts } from '../src/commands/mcp/index.js'
import { Buffer } from 'node:buffer'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { MCP_EXIT, runMcp } from '../src/commands/mcp/index.js'
import { MCP_ERRORS, MCP_PROTOCOL_VERSIONS } from '../src/commands/mcp/protocol.js'
import { createUi } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'
import { runCli } from './cli-process.js'

const TOOL_NAMES = ['take_card', 'card_rules', 'run_check', 'hand_in_evidence', 'ask_question']
const VERSION = '1.2.3'
const [LATEST] = MCP_PROTOCOL_VERSIONS

type Reply = Record<string, unknown>

interface Served {
  exit: number
  replies: Reply[]
  stdout: string
  stderr: string
  asked: unknown[][]
  said: string[]
}

function textOf(stream: PassThrough): string {
  const chunks: Buffer[] = []
  for (let chunk = stream.read() as Buffer | null; chunk !== null; chunk = stream.read() as Buffer | null)
    chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function portsAnswering(asked: unknown[][], noise: PassThrough): McpPorts {
  const answering = (name: string) => (...given: unknown[]) => {
    asked.push([name, ...given])
    noise.write(`noise of ${name}\n`)
    return { done: true, text: `${name} done` }
  }
  return { takeCard: answering('takeCard'), cardRules: answering('cardRules'), runCheck: () => ({ done: false, text: 'two tests are red' }), handInEvidence: () => {
    throw new Error('the bus is busy')
  }, askQuestion: answering('askQuestion') }
}

async function served(chunks: readonly (string | Buffer)[], given: 'ports' | 'no ports' = 'ports'): Promise<Served> {
  const [output, errors] = [new PassThrough(), new PassThrough()]
  const asked: unknown[][] = []
  const said: string[] = []
  const ui = createUi(resolveTheme({ plain: true }), line => said.push(line))
  const exit = await runMcp(ui, given === 'ports' ? portsAnswering(asked, output) : undefined, VERSION, { input: Readable.from(chunks, { objectMode: false }), output, errors })
  const stdout = textOf(output)
  return { exit, stdout, stderr: textOf(errors), asked, said, replies: stdout.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Reply) }
}

function request(id: number | string, method: string, params?: unknown): string {
  return `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`
}

function call(id: number, name: string, given?: unknown): string {
  return request(id, 'tools/call', { name, arguments: given })
}

describe('construct mcp', () => {
  it('answers initialize with its version and tools, ping with nothing, and a notification with no line', async () => {
    const { exit, replies } = await served([
      request(1, 'initialize', { protocolVersion: LATEST, capabilities: {}, clientInfo: { name: 'guest', version: '0' } }),
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
      request('two', 'ping'),
    ])

    expect(exit).toBe(MCP_EXIT.served)
    expect(replies).toEqual([
      { jsonrpc: '2.0', id: 1, result: { protocolVersion: LATEST, capabilities: { tools: {} }, serverInfo: { name: 'construct', version: VERSION } } },
      { jsonrpc: '2.0', id: 'two', result: {} },
    ])
  })

  it('answers initialize with the version the client asked for, and with its latest for one it does not know', async () => {
    const asked = [...MCP_PROTOCOL_VERSIONS, '2024-11-05', undefined]
    const { replies } = await served(asked.map((protocolVersion, index) => request(index, 'initialize', { protocolVersion })))

    expect(replies.map(reply => (reply.result as { protocolVersion: string }).protocolVersion)).toEqual([...MCP_PROTOCOL_VERSIONS, LATEST, LATEST])
  })

  it('lists five tools, and each one requires what it cannot run without', async () => {
    const { replies } = await served([request(1, 'tools/list')])
    const { tools } = replies[0]!.result as { tools: { name: string, description: string, inputSchema: { type: string, properties: object, required: string[] } }[] }

    expect(tools.map(tool => tool.name)).toEqual(TOOL_NAMES)
    expect(tools.map(tool => tool.inputSchema.required)).toEqual([['card'], ['card'], ['card'], ['card'], ['question']])
    expect(tools.filter(tool => tool.description === '' || tool.inputSchema.type !== 'object')).toEqual([])
  })

  it('hands each call to its port, and a refusal or a throw of the port is an error result, not a protocol error', async () => {
    const { asked, replies } = await served([
      call(1, 'take_card', { card: 7 }),
      call(2, 'card_rules', { card: 7 }),
      call(3, 'run_check', { card: 7 }),
      call(4, 'hand_in_evidence', { card: 7 }),
      call(5, 'ask_question', { question: ' which way? ' }),
      call(6, 'ask_question', { question: 'which way?', card: 7 }),
    ])

    expect(asked).toEqual([['takeCard', 7], ['cardRules', 7], ['askQuestion', 'which way?', null], ['askQuestion', 'which way?', 7]])
    expect(replies.map(reply => reply.result)).toEqual([
      { content: [{ type: 'text', text: 'takeCard done' }], isError: false },
      { content: [{ type: 'text', text: 'cardRules done' }], isError: false },
      { content: [{ type: 'text', text: 'two tests are red' }], isError: true },
      { content: [{ type: 'text', text: 'the bus is busy' }], isError: true },
      { content: [{ type: 'text', text: 'askQuestion done' }], isError: false },
      { content: [{ type: 'text', text: 'askQuestion done' }], isError: false },
    ])
  })

  it.each([
    ['an unknown tool', call(1, 'drop_card', { card: 7 }), MCP_ERRORS.invalidParams, 1],
    ['a tool of the prototype', call(1, 'toString'), MCP_ERRORS.invalidParams, 1],
    ['a call with no tool name', request(1, 'tools/call', {}), MCP_ERRORS.invalidParams, 1],
    ['arguments that are no object', call(1, 'take_card', [7]), MCP_ERRORS.invalidParams, 1],
    ['the discovery of a later protocol', request(1, 'server/discover'), MCP_ERRORS.unknownMethod, 1],
    ['broken JSON', '{"jsonrpc":\n', MCP_ERRORS.brokenJson, undefined],
    ['a batch', `[${request(1, 'ping').trim()}]\n`, MCP_ERRORS.invalidRequest, undefined],
    ['another version of JSON-RPC', '{"jsonrpc":"1.0","id":1,"method":"ping"}\n', MCP_ERRORS.invalidRequest, 1],
    ['an id that is null', '{"jsonrpc":"2.0","id":null,"method":"ping"}\n', MCP_ERRORS.invalidRequest, undefined],
  ])('refuses %s, calls no port and goes on serving', async (_name, line, code, id) => {
    const { asked, replies } = await served([line, request(9, 'ping')])

    expect(asked).toEqual([])
    expect(replies).toEqual([{ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message: expect.any(String) } }, { jsonrpc: '2.0', id: 9, result: {} }])
  })

  it.each([
    ['a missing card', call(1, 'take_card'), 'take_card needs card'],
    ['a card that is no number', call(1, 'take_card', { card: '7' }), 'take_card takes card as a positive integer'],
    ['card zero', call(1, 'take_card', { card: 0 }), 'take_card takes card as a positive integer'],
    ['an undeclared argument', call(1, 'take_card', { card: 7, force: true }), 'take_card takes no force'],
    ['an empty question', call(1, 'ask_question', { question: ' ' }), 'ask_question takes question as a text that is not empty'],
  ])('answers %s with an error result the model can correct, and calls no port', async (_name, line, reason) => {
    const { asked, replies } = await served([line])

    expect(asked).toEqual([])
    expect(replies).toEqual([{ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: `${reason}; nothing was called` }], isError: true } }])
  })

  it('prints only the protocol: what a port writes to stdout goes to stderr', async () => {
    const { stdout, stderr } = await served([call(1, 'take_card', { card: 7 })])

    expect(stdout).toBe(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'takeCard done' }], isError: false } })}\n`)
    expect(stderr).toBe('noise of takeCard\n')
  })

  it('reads one message per line however the input is cut, and a last line with no end', async () => {
    const message = Buffer.from(call(1, 'ask_question', { question: 'куда\u2028дальше?' }))
    const cut = message.indexOf(Buffer.from('у')) + 1
    const { asked, replies } = await served([message.subarray(0, cut), message.subarray(cut), '\n', request(2, 'ping').trimEnd()])

    expect(asked).toEqual([['askQuestion', 'куда\u2028дальше?', null]])
    expect(replies.map(reply => reply.id)).toEqual([1, 2])
  })

  it('refuses without ports, names the command that has them and prints nothing to the protocol', async () => {
    const { exit, stdout, said } = await served([request(1, 'ping')], 'no ports')

    expect({ exit, stdout, said }).toEqual({ exit: MCP_EXIT.needsPorts, stdout: '', said: [expect.stringContaining(PLAIN_LORE.mcpNeedsPorts)] })
    expect([LORE, PLAIN_LORE].filter(lore => !lore.mcpNeedsPorts.includes('construct-intake mcp'))).toEqual([])
  })

  it('the published command holds no ports: it refuses on stderr and leaves stdout empty', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'construct-mcp-'))
    const { status, stdout, stderr } = await runCli(['mcp', '--plain'], home)

    expect({ status, stdout }).toEqual({ status: MCP_EXIT.needsPorts, stdout: '' })
    expect(stderr).toContain(PLAIN_LORE.mcpNeedsPorts)
  })
})
