import type { RequestContext, RequestExecutor } from './context.js'
import type { MergeFacts, PatchedFile } from './reach.js'
import { Buffer } from 'node:buffer'
import { windowQuestion } from '../../core/ports/bus-questions.js'
import { cardIdOf, isOwnerWaitNeed, MAIN_BRANCH, mergePolicy, Meter, OWNER_MERGES, OWNER_WAIT_NEEDS, prOf, QUEUE_ACTOR, standingAnswer, suiteFactsAtHead, WEIGHTS_PATH } from './reach.js'
import { text } from './request.js'

const REPO = 'repos/{owner}/{repo}'
const PULL_FILES_PAGE = 100

function textAtHead(meter: Meter, file: string, head: string): string | null {
  try {
    const read = meter.get(`${REPO}/contents/${file}?ref=${head}`) as { content?: string }
    return typeof read.content === 'string' ? Buffer.from(read.content, 'base64').toString('utf8') : null
  }
  catch {
    return null
  }
}

function patchedFilesOfPull(meter: Meter, pr: number): PatchedFile[] {
  const files: PatchedFile[] = []
  for (let page = 1; ; page += 1) {
    const listed = meter.get(`${REPO}/pulls/${pr}/files?per_page=${PULL_FILES_PAGE}&page=${page}`) as PatchedFile[]
    files.push(...listed)
    if (listed.length < PULL_FILES_PAGE)
      return files
  }
}

function mergeFactsUnder(context: RequestContext, windowShard: string | null, cardId: number, pr: number): MergeFacts {
  const meter = new Meter(context.gitHub, () => context.clock().getTime())
  const pull = meter.get(`${REPO}/pulls/${pr}`) as { title?: string, body?: string | null, head?: { ref?: string, sha?: string } }
  const ownerMerges = meter.get(`${REPO}/contents/${OWNER_MERGES}?ref=${MAIN_BRANCH}`) as { content?: string }
  if (typeof ownerMerges.content !== 'string')
    throw new Error(`${OWNER_MERGES} on ${MAIN_BRANCH} came back with no content`)
  const patched = patchedFilesOfPull(meter, pr)
  const files = patched.map(file => file.filename)
  const head = pull.head?.sha
  const suiteAtHead = suiteFactsAtHead(patched, file => head === undefined ? null : textAtHead(meter, file, head))
  return {
    cardId,
    description: pull.body ?? '',
    headRef: pull.head?.ref ?? '',
    title: pull.title ?? '',
    files,
    patched,
    weightsAtHead: files.includes(WEIGHTS_PATH) && head !== undefined ? textAtHead(meter, WEIGHTS_PATH, head) : null,
    ...(suiteAtHead === undefined ? {} : { suiteAtHead }),
    ownerMergesText: Buffer.from(ownerMerges.content, 'base64').toString('utf8'),
    shardActive: false,
    shardUnder: null,
    windowShard,
    decisions: context.port.decisionsInForceAt(context.clock()),
  }
}

function mergeLeftToTheBus(context: RequestContext, pr: number | null, card: number | null): string | null {
  const shard = context.port.windowShardsAt(context.clock())[0]
  const cardId = pr === null ? null : context.observed(pr)?.card_id ?? card
  if (pr === null || cardId === null)
    return null
  try {
    const facts = mergeFactsUnder(context, shard?.id ?? null, cardId, pr)
    if (shard === undefined && facts.suiteAtHead === undefined)
      return null
    const verdict = mergePolicy(facts)
    const under = shard === undefined ? 'the standing decisions' : `the live shard ${shard.id}`
    return verdict.kind === 'allowed' ? `the merge policy under ${under} leaves PR #${pr} to the bus (${verdict.detail}); no owner wait opens` : null
  }
  catch {
    return null
  }
}

export const execute: RequestExecutor = (context, request, payload) => {
  const need = payload.need
  const waitText = text(payload.text)
  const command = text(payload.command)
  if (!isOwnerWaitNeed(need))
    return { done: false, why: `owner.wait names need ${JSON.stringify(need ?? null)}, not one of ${OWNER_WAIT_NEEDS.join(', ')}` }
  if (waitText === null)
    return { done: false, why: 'owner.wait names no text of what the owner decides' }
  if (need === 'command' && command === null)
    return { done: false, why: 'owner.wait --need command names no command' }
  const card = cardIdOf(payload.card)
  const pr = prOf(payload.pr)
  const leftToTheBus = need === 'merge' ? mergeLeftToTheBus(context, pr, card) : null
  if (leftToTheBus !== null)
    return { done: false, why: leftToTheBus }
  const question = windowQuestion({ need, text: waitText, card, pr, command, options: payload.options, recommended: payload.recommended })
  const standing = standingAnswer({ kind: question.kind, decisions: context.port.decisionsInForceAt(context.clock()), suite: null })
  if (standing.kind === 'answered')
    return { done: false, why: `${standing.decision} already answers it; no owner wait opens` }
  const id = context.port.openOwnerWait(context.now(), QUEUE_ACTOR, { need, question, request, lift: { on: [need === 'merge' && pr !== null ? 'pr-merged' : 'owner-answer'] }, ...(command === null ? {} : { command }), ...(card === null ? {} : { card }), ...(pr === null ? {} : { pr }) })
  return { done: true, why: `opened ${id}` }
}
