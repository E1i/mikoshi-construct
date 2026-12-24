import type { Lease } from './depth-sources.js'
import type { ReviewPlan, VisualReading } from './review-depth.js'
import type { CardDecision, ProvenWitness } from './reviewer.js'
import { verdictFileLine } from './review-record.js'

export const PREPARED_TREE_LINE = 'The worker prepared this tree before the session: its dependencies are in place, so run the harness there as it is. Read and run; leave the tree as the worker left it, because the worker compares it before and after the review and a moved HEAD or a changed or new file git does not ignore makes the verdict changes.'

const ONE_PASS = 'Walk every mutation over the changed lines and report every finding of this pass in one verdict, not in portions.'

const UNCHANGED_HEAD = 'The head is the one the earlier verdict read: the code has not changed since. Report no new finding against the code; check each earlier finding, and judge only what a changed card body or pull request description names.'

function reReviewLines(since: string, reviewed: string, head: string | null, findings: readonly string[]): string[] {
  return [
    ...(reviewed === head ? [UNCHANGED_HEAD] : []),
    `This is a re-review: check that each finding of the earlier verdict is closed, one still open stays a finding, and explore the diff ${since}..${head}.`,
    `${since} is the merge-base of main and the head, so that diff is the card's change alone; the earlier verdict read ${reviewed}, and a file that ${reviewed}..${head} shows only because the head merged main is not the card's change.`,
    `A new finding is allowed on the changed lines and on code the change affects: its callers, the modules that depend on it, its tests, and a regression outside the diff that the change causes. Do not re-read the whole pull request without a reason; a new finding on code the change neither touches nor affects, which the first pass already read, is not allowed.`,
    ...findings.map(finding => `Earlier finding: ${finding}`),
  ]
}

function firstDiffLines(since: string, head: string | null, touchFindings: readonly string[], touchNotes: readonly string[]): string[] {
  return [
    `Read only the diff ${since}..${head} against the card, its witnesses, its touches, its creates and its runs (the tests the card's Runs: line names); do not walk the modules it touches.`,
    ...touchFindings.map(finding => `Report as a finding of this review: ${finding}`),
    ...touchNotes.map(note => `Note in the report, not as a finding and no reason for changes; the pull request names it: ${note}`),
  ]
}

export const VISUAL_RUNS_LINE = 'Run no witness, no mutation, no test and no harness in this review: the witness node ran the witnesses on this head, and CI runs the full quality.'

export function shotsOf(plan: ReviewPlan): string[] {
  return plan.depth === 'diff' && plan.visual !== undefined ? [plan.visual.shots] : []
}

function visualLines(head: string | null, plan: Extract<ReviewPlan, { depth: 'diff' }>, { shots }: VisualReading): string[] {
  return [
    `This change is visual-only. Read every before and after shot in ${shots} (the files ending in -before.png and -after.png pair by name) and the diff ${plan.since}..${head}, against the card: judge whether the after shots show what the card asks for and nothing it does not.`,
    'An expression, a condition or a handler in the diff, or a pair of shots that does not show the pages the card changes, is a finding and makes the verdict changes.',
    ...(plan.round === 'first' ? plan.touchFindings.map(finding => `Report as a finding of this review: ${finding}`) : reReviewLines(plan.since, plan.reviewed, head, plan.findings)),
  ]
}

function depthLines(lease: Lease, plan: ReviewPlan): string[] {
  const depth = `Review depth ${plan.depth}: ${plan.why}.`
  if (plan.depth === 'diff' && plan.visual !== undefined)
    return [depth, ...visualLines(lease.head, plan, plan.visual)]
  if (plan.depth === 'diff' && plan.round === 'first')
    return [depth, ...firstDiffLines(plan.since, lease.head, plan.touchFindings, plan.touchNotes), ONE_PASS]
  if (plan.depth === 'diff')
    return [depth, ...reReviewLines(plan.since, plan.reviewed, lease.head, plan.findings), ONE_PASS]
  const ladder = plan.prediction?.verdict === 'ladder'
    ? [`MORSE predicts the ladder by rule ${plan.prediction.rule} (${plan.prediction.why.join(', ')}): cheap is the default path (D-224), so a card or pull request that names no D-76 reason is not a finding.`]
    : []
  return [depth, `Review the whole pull request and walk every module it touches.`, ...ladder, ONE_PASS]
}

const SURVIVING_MUTATIONS_LINE = 'survivingMutations is optional: list only the findings that are a surviving mutation with no behaviour defect. A finding outside it counts as a defect.'

export const ESCAPED_MUTATIONS_LINE = 'Before the push the card session ran the mutations its gate generated on the lines it changed. A survivor there never holds the push; the body of the pull request lists the survived: lines of that gate. Repeat each of those lines word for word in findings and in survivingMutations: they go to the tail card and are no reason for changes. Report another surviving mutation only when it escaped that run, because the gate has no operator for it or printed it under mutations unchecked; do not re-run or re-report a mutation the session already killed.'

export const PR_BODY_NOTES_LINE = 'prBodyNotes is optional: list only the findings about the body of the pull request itself, such as a missing measurement or count line, repeated exactly. When every finding is in survivingMutations, prBodyNotes or outsideTouches, the bus records the verdict as pass and files the surviving mutations as one tail card at p1; a behaviour defect keeps changes and files nothing.'

export const ADVICE_LINE = 'Only a defect of code, tests or the contract makes the verdict changes. A finding only on the description of the pull request, the changeset or the prose of the card is advice: keep it in findings and repeat it exactly in advice; when every finding is advice the bus records the verdict as pass with the findings kept.'

export const REVIEW_BAR_LINE = 'A file outside the touches that nothing reserves, a test and a generated file among them, is a note, not a finding, and no reason for changes: the review node adds it to the card itself. On a .claude, owner-merges, security or other R1 path, and on a registered derived file that does not follow the touches, it stays a finding. A finding whose only complaint is that such an unreserved file lies outside the touches goes into outsideTouches with its path: a mark the bus accepts never makes the verdict changes, alone or beside other findings, and files nothing. A surviving mutation with no behaviour defect is a finding listed in survivingMutations: when every finding is listed there or in outsideTouches, the bus records the verdict as pass on a card of any risk, with the findings kept, and files the mutations word for word as one tail card at p1; a finding outside both lists keeps changes and files nothing.'

const HANDS_OFF = 'Change nothing, commit nothing, push nothing, and post nothing to GitHub.'

export const WITNESS_RUNS_LINE = 'Run the card\'s witnesses and its mutations, each by the command the card names, and nothing wider: never run vitest over a whole test directory, never move a run to the background, and never wait on a run in a polling loop (until or while with sleep); run each command in the foreground and read its result in the same step.'

export const ISOLATION_GAP = 'isolation gap proven by the witness node'

export function provenWitnessLine({ id, run, test }: ProvenWitness, head: string | null): string {
  return `Witness ${id} (${run}, test "${test}") declares [needs ps], which the review sandbox refuses, and the witness node recorded it green on ${head}: do not run it or its mutations. Name it in findings as "${id}: ${ISOLATION_GAP}" and repeat that string exactly in advice; it is no reason for changes on its own.`
}

function witnessLines(lease: Lease, proven: readonly ProvenWitness[]): string[] {
  return [WITNESS_RUNS_LINE, ...proven.map(witness => provenWitnessLine(witness, lease.head))]
}

export const VERDICT_ENDS_LINE = 'The verdict file ends the review: the bus reads it as soon as it is written and ends this session and every process it started, so write it last, once, complete.'

function cardLines(card: string | null): string[] {
  if (card === null)
    return [`Review it against its card (the first line of the pull request description) and the repository's rules. ${HANDS_OFF}`]
  return [
    `Review it against its card, which the bus holds and which follows between the card markers, and the repository's rules; do not read the card from GitHub. ${HANDS_OFF}`,
    ...marked('card', [card.trimEnd()]),
  ]
}

function marked(tag: string, lines: readonly string[]): string[] {
  return [`<${tag}>`, ...lines, `</${tag}>`]
}

export const DECISIONS_BAR_LINE = 'A decision in force on this card is the owner\'s answer and stands over the card\'s text: a finding of the form "the card promises X" is not given when a decision in force on this card allows otherwise.'

export function decisionLines(decisions: readonly CardDecision[]): string[] {
  if (decisions.length === 0)
    return []
  const inForce = decisions.map(decision => `D-${decision.decisionId}: ${decision.text.trimEnd()}`)
  return ['The owner\'s decisions in force on this card follow between the decision markers.', ...marked('decisions', inForce), DECISIONS_BAR_LINE]
}

function prBodyLines(prBody: string | null): string[] {
  return prBody === null ? [] : ['The pull request description, as GitHub held it when the review started, follows between the pull request markers; read it here, not from GitHub.', ...marked('pull-request', [prBody.trimEnd()])]
}

const WIDENED_ENTRY = /^- widened `([^`]+)` — (.+)$/gm

export const WIDENED_CHECK_LINE = 'The node added the paths between the widened markers to the card itself, outside its touches. They are a check of its own: read the change to each one in the diff and say whether the card\'s task needs it. A path the task does not need, such as a leftover mutation or a stray edit, is a finding that names the path, stays out of survivingMutations, prBodyNotes and advice, and makes the verdict changes. For these paths this check stands in place of the rule on files outside the touches.'

function widenedLines(prBody: string | null): string[] {
  const widened = [...(prBody ?? '').matchAll(WIDENED_ENTRY)].map(([, file, reason]) => `${file}: ${reason}`)
  return widened.length === 0 ? [] : [WIDENED_CHECK_LINE, ...marked('widened', widened)]
}

export const BUS_FINDINGS_LINE = 'The bus checked the head before this session and recorded the findings between the bus-finding markers. Each stands as a finding of this review whatever you find: the bus adds it to the verdict itself, and no opinion clears it. Read it, and do not repeat it in your findings.'

export type BusCheckedPlan = ReviewPlan & { busFindings?: readonly string[] }

export function withBusFindings(plan: ReviewPlan, busFindings: readonly string[]): BusCheckedPlan {
  return busFindings.length === 0 ? plan : { ...plan, busFindings }
}

function busFindingLines(plan: BusCheckedPlan): string[] {
  const busFindings = plan.busFindings ?? []
  if (busFindings.length === 0)
    return []
  return [BUS_FINDINGS_LINE, ...marked('bus-findings', busFindings)]
}

export function reviewPrompt(lease: Lease, plan: ReviewPlan, tree: string, verdictPath: string, card: string | null = null, prBody: string | null = null, proven: readonly ProvenWitness[] = [], decisions: readonly CardDecision[] = []): string {
  return [
    `[review:${lease.taskKey}]`,
    `Act as the review role defined in .claude/agents/review.md. Pull request #${lease.pr} of card #${lease.cardId} is checked out at ${tree}, at its head ${lease.head}; read it there.`,
    PREPARED_TREE_LINE,
    ...cardLines(card),
    ...decisionLines(decisions),
    ...prBodyLines(prBody),
    ...depthLines(lease, plan),
    ...(shotsOf(plan).length === 0 ? witnessLines(lease, proven) : [VISUAL_RUNS_LINE]),
    ...widenedLines(prBody),
    ...busFindingLines(plan),
    VERDICT_ENDS_LINE,
    verdictFileLine(verdictPath),
    SURVIVING_MUTATIONS_LINE,
    ESCAPED_MUTATIONS_LINE,
    PR_BODY_NOTES_LINE,
    REVIEW_BAR_LINE,
    ADVICE_LINE,
  ].join('\n')
}
