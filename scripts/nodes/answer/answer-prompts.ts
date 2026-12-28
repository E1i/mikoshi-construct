import type { ShiftGate } from '../../../src/manifest.js'
import type { FailedJobLog } from '../../ports/ci-reading.js'
import type { ClientAdapter, Denial } from '../../ports/client/contract.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import type { CardSession, Lease } from './answer-source.js'
import type { AnswerRequest } from './answerer-contract.js'
import path from 'node:path'
import { roundGate } from '../../ci/prepush.js'
import { treeReportPath } from '../../core/session/places.js'
import { streamReading, WIDE_VITEST_RULE } from '../../ports/session.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'
import { questionRule } from './answer-questions.js'
import { KNOWN_VIOLATIONS } from './answer-tree-scope.js'
import { answerPrompt, gateLine, handoffLines } from './duties/prompt.js'
import { proofsRule } from './finding-proofs.js'

export interface RoundTold {
  request: AnswerRequest
  cardBody: string | null
  gate: ShiftGate
  ownerQuestion: string
  proofs: string
  keepsHandoff: boolean
}

export function roundPrompt({ request, cardBody, gate, ownerQuestion, proofs, keepsHandoff }: RoundTold, ciLog?: FailedJobLog | null, diff?: string | null): string {
  const { card, findingsToProve = [] } = request
  return [answerPrompt(request, cardBody, windowGateRule(card, gate, ownerQuestion), diff, ciLog), WIDE_VITEST_RULE, ...proofsRule(findingsToProve, proofs), ...handoffLines(answerHandoffPath(card.worktree), keepsHandoff)].join('\n')
}

export function violationPrompt(lease: Lease, card: CardSession, ownerQuestion: string): string {
  return [
    `[answer:${lease.taskKey}]`,
    `Your answer added an entry to ${KNOWN_VIOLATIONS}: a new dependency violation, and that file is outside the touches of card #${lease.cardId}. The bus dropped that change in ${card.worktree} and pushed nothing.`,
    `Your part: find a path without the violation — move the code, invert the import, or reach the dependency through a module the policy allows — and leave ${KNOWN_VIOLATIONS} as it is.`,
    `Then repeat the window gate of D-194 in ${card.worktree} and end the session; the bus pushes. Only if no path without the violation exists, the bus pushes nothing and you ask for a decision, naming in text the import that cannot be avoided: ${questionRule(ownerQuestion)}`,
  ].join('\n')
}

export function unselectedWitnessPrompt(lease: Lease, card: CardSession, unselected: readonly UnselectedWitness[], ownerQuestion: string): string {
  return [
    `[answer:${lease.taskKey}]`,
    `Red gate: a witness of card #${lease.cardId} selects no test in ${card.worktree}, so the bus pushed nothing: ${unselectedWitnessesLine(unselected)}.`,
    `Your part: write each witness test under the card's witness file and its title verbatim, so its -t selects it; change neither the card's witnesses nor its body.`,
    `Then repeat the window gate of D-194 in ${card.worktree} and end the session; the bus checks the witnesses again and pushes. Only if the card cannot go on, ${questionRule(ownerQuestion)}`,
  ].join('\n')
}

export function windowGateRule(card: CardSession, gate: ShiftGate, ownerQuestion: string): string {
  return `Run the window gate of D-194 in ${card.worktree}, each as its own command: ${gateLine(gate)}. A session that leaves a clean tree and no unpushed commit runs none of them. A heavy step waits for its turn in the foreground, so give it a Bash timeout of 1800000. End the session when they are green. A red pre-push run is fixed in this session; a broken one prints its finding, and a question record of kind agent-question names it, written as below. Do not commit and do not push: once the session ends the bus commits the tree and pushes it to ${card.branch}. A refused git command is not a question. When the answer cannot be done without a path outside the touches, edit it and name it in the report with the reason; do not ask about it: the bus widens the card to it. Only a path the bus never widens is a question: an R1 path, .claude/**, a security path, a path architecture/owner-merges.md keeps for the owner, a derived file its generator does not rebuild. If the card cannot go on without a decision, the bus pushes nothing and you ${questionRule(ownerQuestion)}`
}

export function ownerQuestionPath(dir: string, session: string, leaseGen: number): string {
  return path.join(dir, `${session}.${leaseGen}.owner.txt`)
}

function denialAimsAt(denial: Denial, file: string): boolean {
  return denial.path === file || denial.command?.includes(file) === true
}

export function refusedOwnerQuestionIn(client: ClientAdapter, stdoutPath: string, file: string): string | null {
  const refused = streamReading(client, stdoutPath).denials?.find(denial => denialAimsAt(denial, file))
  return refused === undefined || refused.text === '' ? null : refused.text
}

export function answerHandoffPath(worktree: string): string {
  return path.join(path.dirname(treeReportPath(worktree)), 'answer-handoff.md')
}

export function roundGateOf(gate: ShiftGate, head: string | null): ShiftGate {
  return head === null ? gate : { ...gate, prepush: roundGate(gate.prepush, head) }
}
