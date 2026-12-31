import type { Readable, Writable } from 'node:stream'
import type { Ui } from '../../ui/console.js'
import type { McpAnswer, McpProperty, McpServer, McpToolDescription } from './protocol.js'
import { replyTo } from './protocol.js'

export const MCP_EXIT = { served: 0, needsPorts: 2 } as const

const SERVER_NAME = 'construct'
const LINE_END = '\n'

export interface McpWindowPorts {
  request: (words: readonly string[]) => McpAnswer
  writeHandoff: (draft: string) => McpAnswer
  readBoard: () => McpAnswer
}

export interface McpPorts {
  window?: McpWindowPorts
  takeCard: (card: number) => McpAnswer
  cardRules: (card: number) => McpAnswer
  runCheck: (card: number) => McpAnswer
  handInEvidence: (card: number) => McpAnswer
  askQuestion: (question: string, card: number | null) => McpAnswer
}

export interface McpStreams {
  input: Readable
  output: Writable
  errors: Writable
}

interface Given {
  card: number | null
  question: string
  words: readonly string[]
  draft: string
}

interface McpTool {
  name: string
  description: string
  takes: Record<string, McpProperty>
  required: string[]
  call: (ports: McpPorts, given: Given) => McpAnswer
}

const CARD: McpProperty = { type: 'integer', description: 'The number of the card, without #' }
const QUESTION: McpProperty = { type: 'string', description: 'What the owner decides, with the options you see' }

function cardTool(name: string, description: string, call: (ports: McpPorts, card: number) => McpAnswer): McpTool {
  return { name, description, takes: { card: CARD }, required: ['card'], call: (ports, { card }) => call(ports, card!) }
}

const TOOLS: readonly McpTool[] = [
  cardTool('take_card', 'Take a card: cuts its tree and branch and records the start on the bus. Installs the packages only when that tree holds pnpm-lock.yaml. Refuses a card the bus itself could launch', (ports, card) => ports.takeCard(card)),
  cardTool('card_rules', 'Read the contract of a card as JSON: what it touches and creates, its risk and its witnesses', (ports, card) => ports.cardRules(card)),
  cardTool('run_check', 'Run the check of this repository in the tree of a card; it can take many minutes', (ports, card) => ports.runCheck(card)),
  cardTool('hand_in_evidence', 'Hand in the work of a card: commits and pushes its tree and opens the pull request', (ports, card) => ports.handInEvidence(card)),
  {
    name: 'ask_question',
    description: 'Ask the owner a question, about a card when one is named; the bus takes it on its next tick',
    takes: { question: QUESTION, card: CARD },
    required: ['question'],
    call: (ports, { question, card }) => ports.askQuestion(question, card),
  },
]

const WORDS: McpProperty = { type: 'array', items: { type: 'string' }, description: 'The words of the request as the command takes them, one per item: the kind first, then each flag and its value' }
const DRAFT: McpProperty = { type: 'string', description: 'The path of the file that holds the draft of the handoff' }

function windowToolsOf(window: McpWindowPorts): readonly McpTool[] {
  return [
    {
      name: 'bus_request',
      description: 'Write a request of the window to the bus, which answers it on its next tick. It never carries the word of the owner',
      takes: { words: WORDS },
      required: ['words'],
      call: (_ports, { words }) => window.request(words),
    },
    {
      name: 'write_handoff',
      description: 'Check a draft and write it as the handoff of the window; a refused draft changes nothing',
      takes: { draft: DRAFT },
      required: ['draft'],
      call: (_ports, { draft }) => window.writeHandoff(draft),
    },
    {
      name: 'read_board',
      description: 'Read the board of the factory: the cards, the pull requests and the waits the bus knows',
      takes: {},
      required: [],
      call: () => window.readBoard(),
    },
  ]
}

function toolsOf({ window }: McpPorts): readonly McpTool[] {
  return window === undefined ? TOOLS : [...TOOLS, ...windowToolsOf(window)]
}

function describedTools(tools: readonly McpTool[]): McpToolDescription[] {
  return tools.map(({ name, description, takes, required }) => ({ name, description, inputSchema: { type: 'object', properties: takes, required, additionalProperties: false } }))
}

function isListOfWords(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(word => typeof word === 'string')
}

function isCardNumber(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function invalidArgument(tool: McpTool, given: Record<string, unknown>): string | null {
  const undeclared = Object.keys(given).filter(name => !Object.hasOwn(tool.takes, name))
  if (undeclared.length > 0)
    return `${tool.name} takes no ${undeclared.join(', ')}`
  const missing = tool.required.filter(name => given[name] === undefined)
  if (missing.length > 0)
    return `${tool.name} needs ${missing.join(', ')}`
  if (given.card !== undefined && !isCardNumber(given.card))
    return `${tool.name} takes card as a positive integer`
  const emptyText = ['question', 'draft'].find(name => given[name] !== undefined && textOf(given[name]) === '')
  if (emptyText !== undefined)
    return `${tool.name} takes ${emptyText} as a text that is not empty`
  if (given.words !== undefined && !isListOfWords(given.words))
    return `${tool.name} takes words as a list of texts that is not empty`
  return null
}

function answerOf(call: () => McpAnswer): McpAnswer {
  try {
    return call()
  }
  catch (error) {
    return { done: false, text: error instanceof Error ? error.message : String(error) }
  }
}

function callTool(ports: McpPorts, name: string, given: Record<string, unknown>): McpAnswer | null {
  const tool = toolsOf(ports).find(known => known.name === name)
  if (tool === undefined)
    return null
  const reason = invalidArgument(tool, given)
  if (reason !== null)
    return { done: false, text: `${reason}; nothing was called` }
  const card = isCardNumber(given.card) ? given.card : null
  const words = isListOfWords(given.words) ? given.words : []
  return answerOf(() => tool.call(ports, { card, question: textOf(given.question), words, draft: textOf(given.draft) }))
}

async function* linesOf(input: Readable): AsyncGenerator<string> {
  input.setEncoding('utf8')
  let rest = ''
  for await (const chunk of input) {
    const lines = `${rest}${String(chunk)}`.split(LINE_END)
    rest = lines.pop()!
    yield* lines
  }
  yield rest
}

async function withProtocolOnlyOutput(output: Writable, errors: Writable, serve: (write: (line: string) => void) => Promise<void>): Promise<void> {
  const original = output.write
  const write = original.bind(output) as (text: string) => boolean
  output.write = errors.write.bind(errors) as Writable['write']
  try {
    await serve(line => void write(`${line}${LINE_END}`))
  }
  finally {
    output.write = original
  }
}

export async function runMcp(ui: Ui, ports: McpPorts | undefined, version: string, streams: McpStreams): Promise<number> {
  if (ports === undefined) {
    ui.flatline(ui.lore.mcpNeedsPorts)
    return MCP_EXIT.needsPorts
  }
  const server: McpServer = { info: { name: SERVER_NAME, version }, tools: describedTools(toolsOf(ports)), call: (name, given) => callTool(ports, name, given) }
  await withProtocolOnlyOutput(streams.output, streams.errors, async (write) => {
    for await (const line of linesOf(streams.input)) {
      const reply = line.trim() === '' ? null : replyTo(line, server)
      if (reply !== null)
        write(reply)
    }
  })
  return MCP_EXIT.served
}
