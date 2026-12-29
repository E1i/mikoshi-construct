import type { McpPorts } from '../../src/commands/mcp/index.js'
import type { McpAnswer } from '../../src/commands/mcp/protocol.js'
import { cardLine } from '../../src/card/grammar.js'
import { parseParkingFile } from '../../src/card/parking.js'

const SHIFT = 'shift'

export const CHECK_ENTRY = 'scripts/ci/prepush-entry.ts'

export interface McpCalls {
  cardText: (card: number) => string | null
  holdOf: (card: number) => string | null
  startTask: (branch: string, line: string) => { stdout: readonly string[], stderr: readonly string[], exitCode: number }
  cardContract: (card: number, say: (text: string) => void) => number
  treeOf: (card: number) => string
  hasCheck: (tree: string) => boolean
  check: (tree: string) => { exitCode: number | null, output: string, errors: string }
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

export function mcpPortsOf(calls: McpCalls): McpPorts {
  const inItsTree = (card: number, run: (tree: string) => McpAnswer): McpAnswer => {
    const tree = calls.treeOf(card)
    return calls.hasCheck(tree) ? run(tree) : refused(`card #${card} has no tree with ${CHECK_ENTRY} at ${tree}: take the card first; nothing was run`)
  }
  return {
    takeCard: (card) => {
      const text = calls.cardText(card)
      if (text === null)
        return refused(`card #${card} has no admitted text in the bus; nothing written`)
      const parsed = parseParkingFile(`${card}.md`, text)
      if (parsed.kind === 'refused')
        return refused(`the admitted text of card #${card} is refused by the card grammar: ${parsed.reason}; nothing written`)
      const { who, task } = parsed.parked
      if (who === SHIFT && calls.holdOf(card) === null)
        return refused(`card #${card} is the shift's and nobody holds it, so the bus could launch it too: a guest takes only a card that is held or is not the shift's; nothing written`)
      const { stdout, stderr, exitCode } = calls.startTask(task.branch, cardLine(task.card))
      return { done: exitCode === 0, text: [...stdout, ...stderr].join('\n') }
    },
    cardRules: card => collected(say => calls.cardContract(card, say)),
    runCheck: card => inItsTree(card, (tree) => {
      const { exitCode, output, errors } = calls.check(tree)
      return { done: exitCode === 0, text: `${output}${errors}`.trimEnd() }
    }),
    handInEvidence: card => inItsTree(card, tree => collected(say => calls.treePr(card, tree, say))),
    askQuestion: (question, card) => ({ done: true, text: `the question is window request ${calls.ownerWait(question, card)}; the bus answers it on its next tick` }),
  }
}
