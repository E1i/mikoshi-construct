import type { DatabaseSync } from 'node:sqlite'
import type { SHARD_REVOKED } from '../core/events.js'
import type { InForceDecision } from './decisions/index.js'
import { SHARD_EXPIRED } from '../core/events.js'
import { decisionCommand, lapsed, termOf, visibleToCard } from './decisions/decisions.js'
import { inForceDecisions } from './decisions/index.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from './decisions/read.js'

export const WINDOW_SHARD_HOURS = 6
export const SHARD_NOTICE_HOURS = 2
export const DECISIONS_SCOPE = 'merge+decisions'
export const WINDOW_SCOPES = ['merge', DECISIONS_SCOPE] as const
export const VERSION_PR_RESERVATION = 'version-pr'
export const DROPPED_WITNESS = 'dropped-witness'
export const WITNESS_MOVED = 'witness-moved'
export const AGENT_QUESTION = 'agent-question'
export const RATCHET_GROWTH = 'ratchet-growth'
export const CARD_RECUT = 'card-recut'
export const OWNER_KEPT_DECISION = 'owner-kept-decision'
export const OWNER_PATH = 'owner-path'
export const OWNER_DECIDES = 'owner'
export const WINDOW_DECIDES = 'window'

export type StopDecider = typeof OWNER_DECIDES | typeof WINDOW_DECIDES

export interface StopKind {
  risk: string
  underAnyShard: boolean
  asks: (question: string) => boolean
}

const SENTENCE_END = /(?<=[.?!;])\s+/
const DROPS_A_WITNESS = /\b(?:drop|dropp(?:ed|ing)|remov(?:e|ed|ing))\s[^.?!]*witness|witness(?:es)?\s[^.?!]*\b(?:dropped|removed)\b/i
const WITNESS_REF = String.raw`(?:(?:the\s+)?witness(?:es)?(?:\s+W\d+)?|W\d+)`
const TO_ANOTHER_CARD = String.raw`(?:to|into)\s+(?:another\s+card|(?:card\s+)?#\d+|(?:the\s+)?node-contract-suite)\b`
const BEING = String.raw`(?:(?:is|was|are|were|gets|got|has\s+been|have\s+been)\s+)?`
const MOVES_THE_WITNESS = new RegExp(String.raw`\b(?:mov(?:e|es|ing)|transfer(?:s|ring)?|carr(?:y|ies|ying))\s+${WITNESS_REF}\s+${TO_ANOTHER_CARD}`, 'i')
const THE_WITNESS_IS_MOVED = new RegExp(String.raw`\b${WITNESS_REF}\s+${BEING}(?:moved|transferred|carried)\s+${TO_ANOTHER_CARD}`, 'i')
const NEGATES = /\b(?:not|never|no|nor|cannot)\b|n't\b/i
const WITNESS_ID = /\bW\d+\b/g
const WITNESS_WORD = /\bwitness(?:es)?\b/gi
const ASKS_ON_RATCHET_GROWTH = /contract\/ratchet\.json|\bratchet[- ]growth\b|\bgr[eo]w(?:s|n|ing)?\s+(?:the\s+|a\s+)?(?:ratchet|boundary)\b|\b(?:ratchet|boundary)\s+(?:row\s+)?(?:\S+\s+)?gr[eo]w(?:s|n|ing)?\b/i
const THE_CARD = String.raw`(?:(?:the|this|a)\s+)?(?:(?:card|task)(?:\s+#?\d+)?|#\d+)`
const ENDS_THE_CARD = String.raw`(?=\s*(?:$|[?.!,;:]\B)|\s+(?:in|into|by|up|along|across|per|to|before|after|first|so|and|or|now|then|is|was|would|will)\b)`
const RECUTS_THE_CARD = new RegExp(String.raw`(?<![-\w])re-?cut(?:s|ting)?(?![-\w])|\bsplit(?:s|ting)?\s+(?:up\s+)?${THE_CARD}${ENDS_THE_CARD}|${THE_CARD}\s+(?:(?:now|then|also|should|must|could|would|can|may|might|will|shall)\s+|(?:needs?|has|have|ought)\s+to\s+){0,2}be\s+split\b`, 'i')
const CLAUSE_END = /[,;:—–]|\s-\s/
const NEGATES_THE_CLAUSE = /\b(?:nothing|none|neither)\b/i
const LEFT_TO_THE_OWNER = /\bowner\s+(?:has\s+)?(?:kept|keeps|reserved|reserves)\b|\b(?:kept|reserved)\s+(?:by|for)\s+the\s+owner\b|\bowner\s+(?:must|has\s+to|needs\s+to|should)\s+(?:decide|take|choose|approve)\b|\b(?:is|stays|remains)\s+the\s+owner['’]s\b|\bfor\s+the\s+owner\s+to\s+(?:decide|take|choose|approve)\b/i

const THIS_CARD = String.raw`(?:(?:the|this)\s+card|(?:card\s+)?#\d+)`
const SCOPE = String.raw`(?:touches|creates|scope)(?:\s+of\s+${THIS_CARD})?`
const THE_SCOPE = String.raw`(?:(?:the|my|its|these|this)\s+)?(?:card(?:['’]s)?\s+)?(?:declared\s+|admitted\s+)?${SCOPE}(?:\s+as\s+admitted)?`
const PATH = String.raw`[^\s,;?/.]*[/.][^\s,;?]+`
const NAMED = String.raw`(?:(?:it|them|they|(?:this|that|the)\s+(?:file|path)|(?:these|those|the)\s+(?:files|paths))\b|${PATH}(?:(?:\s*,\s*(?:and\s+)?|\s+(?:and|or)\s+)${PATH})*)`
const MODAL = String.raw`(?:may|can|could|should|shall|would)`
const ASKER = String.raw`(?:I|we|you|it|the\s+(?:card|session|window|node|bus))`
const WIDENABLE = String.raw`(?:${THE_SCOPE}|${THIS_CARD}|it|they|them)`
const TO_NAMED = String.raw`\s+(?:to|by|with|for)(?:\s+(?:cover|include))?\s+${NAMED}`
const OUTSIDE = String.raw`(?:outside|beyond|not\s+(?:in|within|covered\s+by)|missing\s+from)\s+${THE_SCOPE}`
const WORKER = String.raw`(?:(?:the|this|that|my|its|a|an)\s+)?(?:(?!(?:is|are|was|has|and|or|but|not|no)\s)[\w-]+\s+){0,2}(?:tests?|witness(?:es)?|fix|change|card|task|answer|work|code|edit|module|import|caller|reader|gate|typecheck|lint|refactoring|rename|session)(?:\s+(?:W|#)\d+)?`
const NEEDING = String.raw`(?:I|we|it|they|${PATH}|${WORKER}(?:\s+(?:of|in|for)\s+${PATH})?)`
const NEEDS = String.raw`(?:(?:also|only|still)\s+)?(?:(?:(?:needs?|has|have)\s+to|must)\s+(?:edit|change|touch|modify|import|read|use|call|update)|needs?|requires?|imports?|reads?|uses?|calls?|edits?|changes?|touches|records?|depends?\s+on|relies\s+on|(?:is|are|lives?|belongs?|goes)\s+in)`
const NOT_WITHOUT = String.raw`(?:(?:cannot|can\s+not|can['’]t)\s+(?:be\s+(?:done|made|finished|completed|written|built|fixed)|pass|compile|work|go\s+on)|(?:does\s+not|doesn['’]t)\s+(?:pass|compile|work)|(?:is|are)\s+(?:impossible|not\s+possible|blocked|red)|fails?|stays?\s+red)\s+without(?:\s+(?:a\s+change\s+to|editing|changing|touching))?`
const IS_NEEDED = String.raw`(?:is|are)\s+(?:needed|required|imported|read|used|called)\s+(?:by|for|in)\s+(?:${PATH}|${WORKER})`
const ABOUT_THE_NAMED = String.raw`(?:,?\s+which\s+(?:${NEEDS}\s+${NAMED}|${NEEDING}\s+${NEEDS}|${IS_NEEDED})|,?\s+whose\s+tests?\s+(?:fails?|timed\s+out)(?:\s+under\s+load)?|,?\s+(?:which\s+(?:is|are)\s+)?${OUTSIDE}|\s+the\s+way\s+${PATH}\s+does)?`

const REQUESTS = [
  String.raw`${THE_SCOPE}(?:\s+also)?\s+(?:cover|include|take|name)\s+${NAMED}`,
  String.raw`${WIDENABLE}(?:\s+also)?\s+(?:widen|extend)${TO_NAMED}`,
  String.raw`${WIDENABLE}(?:\s+also)?\s+be\s+(?:widened|extended)(?:${TO_NAMED})?`,
  String.raw`${ASKER}(?:\s+also)?\s+(?:widen|extend)\s+${WIDENABLE}(?:${TO_NAMED})?`,
  String.raw`${ASKER}(?:\s+also)?\s+(?:add|include)\s+${NAMED}(?:\s+(?:to|in)\s+${THE_SCOPE})?`,
  String.raw`${ASKER}(?:\s+also)?\s+(?:edit|change|touch|modify)\s+${NAMED}`,
  String.raw`${NAMED}(?:\s+also)?\s+be\s+(?:edited|changed|touched|modified)`,
  String.raw`${NAMED}(?:\s+also)?\s+be\s+(?:added|included|covered)(?:\s+(?:to|in|by)\s+${THE_SCOPE})?`,
].map(request => String.raw`${MODAL}\s+${request}${ABOUT_THE_NAMED}(?:,?\s+(?:too|as\s+well|please))?`)

const STATEMENTS = [
  String.raw`${THE_SCOPE}\s+(?:(?:do|does)\s+not|don['’]t|doesn['’]t)\s+(?:cover|include|name|reach|list|allow)\s+${NAMED}${ABOUT_THE_NAMED}`,
  String.raw`${THE_SCOPE}\s+(?:miss(?:es)?|lacks?)\s+${NAMED}${ABOUT_THE_NAMED}`,
  String.raw`${NAMED}\s+(?:is|are)\s+${OUTSIDE}`,
  String.raw`${NEEDING}\s+${NEEDS}\s+${NAMED},?\s+(?:which\s+(?:is|are)\s+)?${OUTSIDE}`,
  String.raw`(?:widen|extend)\s+${WIDENABLE}(?:${TO_NAMED})?`,
  String.raw`add\s+${NAMED}\s+to\s+${THE_SCOPE}`,
]

const REASONS = [
  String.raw`${NEEDING}\s+${NEEDS}\s+${NAMED}${ABOUT_THE_NAMED}`,
  String.raw`${NEEDING}\s+${NOT_WITHOUT}\s+${NAMED}`,
  String.raw`${NAMED}\s+${IS_NEEDED}`,
]

const anyOf = (clauses: readonly string[]): string => String.raw`(?:(?:please|so|and|but|because|since|then)\s+)*(?:${clauses.join('|')})`
const BESIDE = String.raw`(?:\s*[,;:—–]\s*|\s+(?=(?:so|and|but|because|since)\s))`
const ENDS = String.raw`\s*[.?!;]*$`
const NEXT_CLAUSE_ON_THE_PATH = new RegExp(String.raw`${anyOf([...REQUESTS, ...STATEMENTS, ...REASONS])}(?:${BESIDE}|${ENDS})`, 'giy')
const ASKS_FOR_THE_PATH = new RegExp(String.raw`(?:^|${BESIDE})${anyOf([...REQUESTS, ...STATEMENTS])}(?=${BESIDE}|${ENDS})`, 'i')

function namesOneWitness(sentence: string): boolean {
  const ids = new Set(sentence.match(WITNESS_ID) ?? [])
  return ids.size === 1 || (ids.size === 0 && (sentence.match(WITNESS_WORD) ?? []).length === 1)
}

function sentencesOf(question: string): string[] {
  return question.split(SENTENCE_END)
}

function movesAWitness(sentence: string): boolean {
  return !DROPS_A_WITNESS.test(sentence) && (MOVES_THE_WITNESS.test(sentence) || THE_WITNESS_IS_MOVED.test(sentence)) && !NEGATES.test(sentence) && namesOneWitness(sentence)
}

function saysPlainly(words: RegExp, question: string): boolean {
  return sentencesOf(question).flatMap(sentence => sentence.split(CLAUSE_END)).some(clause => words.test(clause) && !NEGATES.test(clause) && !NEGATES_THE_CLAUSE.test(clause))
}

export function witnessDropped(question: string): boolean {
  return sentencesOf(question).some(sentence => DROPS_A_WITNESS.test(sentence))
}

export function witnessMoved(question: string): boolean {
  return sentencesOf(question).some(movesAWitness)
}

function says(words: RegExp): (question: string) => boolean {
  return question => words.test(question)
}

export const STOP_KINDS: Readonly<Record<string, StopKind>> = {
  [VERSION_PR_RESERVATION]: { risk: 'R1', underAnyShard: true, asks: says(/version pull request|changeset-release|chore: version packages/i) },
  'npm-stage': { risk: 'R1', underAnyShard: true, asks: says(/\bnpm\b/i) },
  'security-invariants': { risk: 'R1', underAnyShard: true, asks: says(/security-invariants/i) },
  [RATCHET_GROWTH]: { risk: 'R1', underAnyShard: true, asks: says(ASKS_ON_RATCHET_GROWTH) },
  'claude-config': { risk: 'R1', underAnyShard: false, asks: says(/(?:^|[^\w.])\.claude\//) },
  'owner-merges': { risk: 'R1', underAnyShard: false, asks: says(/owner-merges/i) },
  'workflows': { risk: 'R1', underAnyShard: false, asks: says(/\.github\/workflows/i) },
  [DROPPED_WITNESS]: { risk: 'R1', underAnyShard: false, asks: witnessDropped },
  [WITNESS_MOVED]: { risk: 'R4', underAnyShard: false, asks: witnessMoved },
  'outside-touches': { risk: 'R3', underAnyShard: false, asks: says(/\b(?:outside|not in) the touches\b/i) },
  [AGENT_QUESTION]: { risk: 'R3', underAnyShard: false, asks: () => true },
}

export function deciderOf(kind: StopKind): StopDecider {
  return kind.risk === OWNER_EVEN_UNDER_THE_DECISION ? OWNER_DECIDES : WINDOW_DECIDES
}

export const STOP_DECIDERS_UNDER_A_SHARD: Readonly<Record<string, StopDecider>> = Object.fromEntries(
  Object.entries(STOP_KINDS).map(([name, kind]) => [name, deciderOf(kind)]),
)

function kindsWhere(keep: (kind: StopKind) => boolean): Readonly<Record<string, StopKind>> {
  return Object.fromEntries(Object.entries(STOP_KINDS).filter(([, kind]) => keep(kind)))
}

export const OWNERS_OF_A_STOP = kindsWhere(kind => deciderOf(kind) === OWNER_DECIDES)
export const OWNERS_UNDER_ANY_SHARD = kindsWhere(kind => deciderOf(kind) === OWNER_DECIDES && kind.underAnyShard)

export type WindowScope = typeof WINDOW_SCOPES[number]

export interface ShardReads {
  unendedWindowShardRows: (db: DatabaseSync) => readonly { id: unknown, by: unknown, scope: unknown, until: unknown }[]
  unspentShardRows: (db: DatabaseSync, cardId: number, pr: number | null) => readonly { id: unknown, under: unknown }[]
  shardUsedByRun: (db: DatabaseSync, run: string) => boolean
}

type WindowShardReads = Pick<ShardReads, 'unendedWindowShardRows'>

export interface UnspentShard {
  id: string
  under: number | null
}

export interface WindowShard {
  id: string
  by: string
  scope: WindowScope
  until: string
}

export function isWindowScope(value: unknown): value is WindowScope {
  return WINDOW_SCOPES.includes(value as WindowScope)
}

function unendedWindowShards(db: DatabaseSync, reads: WindowShardReads): WindowShard[] {
  return reads.unendedWindowShardRows(db).flatMap(row =>
    typeof row.id === 'string' && typeof row.by === 'string' && isWindowScope(row.scope) && typeof row.until === 'string'
      ? [{ id: row.id, by: row.by, scope: row.scope, until: row.until }]
      : [])
}

export function activeWindowShards(db: DatabaseSync, reads: WindowShardReads, now: Date): WindowShard[] {
  return unendedWindowShards(db, reads).filter(shard => Date.parse(shard.until) > now.getTime())
}

export function activeDecisionsShard(db: DatabaseSync, reads: WindowShardReads, now: Date): WindowShard | null {
  return activeWindowShards(db, reads, now).find(shard => shard.scope === DECISIONS_SCOPE) ?? null
}

function reservedBy(kinds: Readonly<Record<string, StopKind>>, question: string): string | null {
  return Object.entries(kinds).find(([, kind]) => kind.asks(question))?.[0] ?? null
}

export function ownersUnderAnyShard(question: string): string | null {
  return reservedBy(OWNERS_UNDER_ANY_SHARD, question)
}

export function ownersOfAStop(question: string): string | null {
  return reservedBy(OWNERS_OF_A_STOP, question)
}

export function ownerDecisionAsked(question: string, paths: readonly string[], ownsPath: (path: string) => boolean): string | null {
  const kind = ownersOfAStop(question)
  if (kind !== null)
    return kind
  if (saysPlainly(RECUTS_THE_CARD, question))
    return CARD_RECUT
  if (saysPlainly(LEFT_TO_THE_OWNER, question))
    return OWNER_KEPT_DECISION
  return paths.some(ownsPath) ? OWNER_PATH : null
}

function staysOnThePath(sentence: string): boolean {
  return sentence.replace(NEXT_CLAUSE_ON_THE_PATH, '') === ''
}

export function asksForThePath(question: string): boolean {
  const sentences = sentencesOf(question.trim().replace(/\s+/g, ' '))
  return sentences.every(staysOnThePath) && sentences.some(sentence => ASKS_FOR_THE_PATH.test(sentence))
}

export function asksOnlyAbout(questions: readonly string[], paths: readonly string[]): boolean {
  return paths.length > 0 && questions.every(question => paths.some(file => question.includes(file)) && asksForThePath(question)) && ownerDecisionAsked(questions.join('; '), [], () => false) === null
}

export function stopKindOf(question: string): string {
  return ownersOfAStop(question) ?? reservedBy(STOP_KINDS, question) ?? AGENT_QUESTION
}

export function deciderUnderAShard(question: string): StopDecider {
  return STOP_DECIDERS_UNDER_A_SHARD[stopKindOf(question)] ?? WINDOW_DECIDES
}

export function cardDecisionCommand(cardId: number): string {
  return decisionCommand('<decision>', [cardId])
}

export interface WindowShardEnded {
  ts: string
  type: typeof SHARD_REVOKED | typeof SHARD_EXPIRED
  actor: string
  cardId: null
  pr: null
  head: null
  dedupeKey: string
  payload: { id: string }
  legacy: boolean
}

export function windowShardEnded(type: typeof SHARD_REVOKED | typeof SHARD_EXPIRED, actor: string, id: string, now: Date): WindowShardEnded {
  return { ts: now.toISOString(), type, actor, cardId: null, pr: null, head: null, dedupeKey: `${type}:${id}`, payload: { id }, legacy: false }
}

export function expiredWindowShards(db: DatabaseSync, reads: WindowShardReads, now: Date, actor: string): WindowShardEnded[] {
  return unendedWindowShards(db, reads).filter(shard => Date.parse(shard.until) <= now.getTime()).map(shard => windowShardEnded(SHARD_EXPIRED, actor, shard.id, now))
}

interface HeldDecisions {
  at: number
  decisions: InForceDecision[]
}

const heldDecisions = new WeakMap<DatabaseSync, HeldDecisions>()

export function decisionsInForceAt(db: DatabaseSync, now: Date): InForceDecision[] {
  const held = heldDecisions.get(db)
  if (held !== undefined && held.at === now.getTime())
    return held.decisions
  return inForceDecisions(db).filter(decision => !lapsed(termOf(decision.text), now))
}

export function withDecisionsHeldAt<T>(db: DatabaseSync, now: Date, work: () => T): T {
  const outer = heldDecisions.get(db)
  heldDecisions.set(db, { at: now.getTime(), decisions: decisionsInForceAt(db, now) })
  try {
    return work()
  }
  finally {
    if (outer === undefined)
      heldDecisions.delete(db)
    else
      heldDecisions.set(db, outer)
  }
}

export function cardDecisionLines(db: DatabaseSync, cardId: number, now: Date): string[] {
  return decisionsInForceAt(db, now)
    .filter(decision => visibleToCard(decision, cardId))
    .map(decision => `D-${decision.decisionId}: ${decision.text}`)
}

export function shardActive(db: DatabaseSync, reads: Pick<ShardReads, 'shardUsedByRun'>, run: string | null): boolean {
  if (run === null)
    return false
  return reads.shardUsedByRun(db, run)
}

function covers(under: unknown, decisions: readonly InForceDecision[]): under is number | null {
  return under === null || (typeof under === 'number' && decisions.some(decision => decision.decisionId === under))
}

export function unspentShard(db: DatabaseSync, reads: Pick<ShardReads, 'unspentShardRows'>, cardId: number, pr: number | null, decisions: readonly InForceDecision[] = []): UnspentShard | null {
  for (const row of reads.unspentShardRows(db, cardId, pr)) {
    if (typeof row.id === 'string' && covers(row.under, decisions))
      return { id: row.id, under: row.under }
  }
  return null
}
