import type { ParkedTask } from '../../src/card/parking.js'
import type { McpPorts, McpWindowPorts } from '../../src/commands/mcp/index.js'
import type { McpAnswer } from '../../src/commands/mcp/protocol.js'
import type { ProgramEnd, ProgramResult } from '../ports/child-process.js'
import { cardLine } from '../../src/card/grammar.js'
import { parseParkingFile } from '../../src/card/parking.js'

const SHIFT = 'shift'

export type CheckOfTree = { run: () => ProgramResult } | { missing: string }

type Say = (text: string) => void

export interface McpWindowCalls {
  request: (words: readonly string[], say: Say) => number
  writeHandoff: (draft: string, say: Say) => number
  readBoard: (say: Say) => number
}

export interface McpCalls {
  window: McpWindowCalls | null
  cardText: (card: number) => string | null
  holdOf: (card: number) => string | null
  startTask: (branch: string, line: string) => { stdout: readonly string[], stderr: readonly string[], exitCode: number }
  cardContract: (card: number, say: (text: string) => void) => number
  treeOf: (card: number) => string
  hasTree: (tree: string) => boolean
  checkOf: (tree: string) => CheckOfTree
  treePr: (card: number, tree: string, say: (line: string) => void) => number
  ownerWait: (question: string, card: number | null) => number
}

function refused(text: string): McpAnswer {
  return { done: false, text }
}

function collected(run: (say: (text: string) => void) => number): McpAnswer {
  const said: string[] = []
  const done = run(text => said.push(text.trimEnd())) === 0
  return { done, text: said.join('\n') }
}

function windowPortsOf({ request, writeHandoff, readBoard }: McpWindowCalls): McpWindowPorts {
  return {
    request: words => collected(say => request(words, say)),
    writeHandoff: draft => collected(say => writeHandoff(draft, say)),
    readBoard: () => collected(readBoard),
  }
}

function whyCutShort({ exitCode, signal, startError, runError }: ProgramEnd): string | null {
  if (startError !== null)
    return `the check did not start: ${startError.message}`
  if (runError !== null)
    return `the check was cut short: ${runError.message}`
  if (signal !== null)
    return `the check was ended by ${signal}`
  return exitCode === 0 ? null : `the check ended with exit code ${exitCode}`
}

export function mcpPortsOf(calls: McpCalls): McpPorts {
  const forTheGuest = (card: number, run: (task: ParkedTask['task']) => McpAnswer): McpAnswer => {
    const text = calls.cardText(card)
    if (text === null)
      return refused(`card #${card} has no admitted text in the bus; nothing was done`)
    const parsed = parseParkingFile(`${card}.md`, text)
    if (parsed.kind === 'refused')
      return refused(`the admitted text of card #${card} is refused by the card grammar: ${parsed.reason}; nothing was done`)
    const { who, task } = parsed.parked
    return who === SHIFT && calls.holdOf(card) === null
      ? refused(`card #${card} is the shift's and nobody holds it, so the bus may launch it or run it now: a guest works only a card that is held or is not the shift's; nothing was done`)
      : run(task)
  }
  const inItsTree = (card: number, run: (tree: string) => McpAnswer): McpAnswer => forTheGuest(card, () => {
    const tree = calls.treeOf(card)
    return calls.hasTree(tree) ? run(tree) : refused(`card #${card} has no tree at ${tree}: take the card first; nothing was done`)
  })
  return {
    ...(calls.window === null ? {} : { window: windowPortsOf(calls.window) }),
    takeCard: card => forTheGuest(card, (task) => {
      const { stdout, stderr, exitCode } = calls.startTask(task.branch, cardLine(task.card))
      return { done: exitCode === 0, text: [...stdout, ...stderr].join('\n') }
    }),
    cardRules: card => collected(say => calls.cardContract(card, say)),
    runCheck: card => inItsTree(card, (tree) => {
      const check = calls.checkOf(tree)
      if ('missing' in check)
        return refused(`card #${card} has no check to run: ${check.missing}; nothing was done`)
      const ended = check.run()
      const why = whyCutShort(ended)
      return { done: why === null, text: [`${ended.output}${ended.errors}`.trimEnd(), why ?? ''].filter(part => part !== '').join('\n') }
    }),
    handInEvidence: card => inItsTree(card, tree => collected(say => calls.treePr(card, tree, say))),
    askQuestion: (question, card) => ({ done: true, text: `the question is window request ${calls.ownerWait(question, card)}; the bus answers it on its next tick` }),
  }
}
