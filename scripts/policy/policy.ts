import type { DatabaseSync } from 'node:sqlite'
import type { Witness } from '../ports/witnesses.js'
import type { InForceDecision } from './decisions/index.js'
import { readBodyCard } from '../../src/card/grammar.js'
import { RISK_LEVELS, riskOf } from '../../src/card/risk.js'
import { judgedFieldWitnessesOf, witnessesOf } from '../../src/card/witness-fields.js'
import { isChangeWitness, ownerPathsOf } from '../../src/commands/intake/check.js'
import { WEIGHTS_PATH } from '../ci/weights-law.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../core/card-automaton.js'
import { CARD_ADMITTED, WITNESS_RECORDED } from '../core/events.js'
import { GENERATED_FILES, judgedBySource } from '../core/generated-files.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from './decisions/read.js'
import { listEntriesAddedBy } from './derived-files.js'
import { matchGlob } from './shredder/glob.js'
import { readOwnerMergeKinds } from './shredder/reader.js'
import { createdPaths, DERIVED_REGISTRY, isRegisteredDerived } from './touch-scope.js'
import { VERSION_BRANCH } from './version-branch.js'

export { VERSION_BRANCH }

export const OWNER_MERGES = 'architecture/owner-merges.md'
export const RELEASE_KIND = 'release'
export const MERGES_UNDER_A_SHARD = 'merges under a shard'
const MERGES_UNDER_A_SHARD_VALUES: Readonly<Record<string, boolean>> = { yes: true, no: false }
const OWNER_KINDS_HEADER = '| kind |'
export const OWNER_PR_MERGED_BY_THE_BUS = 77
export const MATRIX_COUNT_LINE = /■ \d+ □ \d+ · \d+/
const MATRIX_REQUIRED_UNDER = ['src/', 'templates/']

export type AuthorityRule
  = | 'version_pr'
    | 'no_shard_merge'
    | 'owner_merges_unread'
    | 'owner_by_risk'
    | 'reserved'
    | 'decision_unread'
    | 'owner_without_shard'
    | 'r1'
    | 'no_matrix_count_line'
    | 'unsandboxed_command'
    | 'ratchet_grows'
    | 'known_violations_grow'

export const OWNER_MERGES_RULES: ReadonlySet<AuthorityRule> = new Set(['version_pr', 'no_shard_merge', 'owner_merges_unread', 'owner_by_risk', 'reserved', 'owner_without_shard', 'r1', 'unsandboxed_command', 'ratchet_grows', 'known_violations_grow'])

export type AllowedRule = 'auto' | 'owner_under_shard' | 'owner_by_decision' | 'owner_after_round_limit'

export type MergeVerdict
  = | { kind: 'allowed', rule: AllowedRule, detail: string }
    | { kind: 'denied', rule: AuthorityRule, detail: string }

export interface PatchedFile {
  filename: string
  patch?: string
  additions?: number
  status?: string
}

export interface MergeFacts {
  cardId: number
  description: string
  headRef: string
  title: string
  files: readonly string[]
  patched: readonly PatchedFile[]
  ownerMergesText: string
  shardActive: boolean
  shardUnder: number | null
  windowShard: string | null
  decisions: readonly InForceDecision[]
  weightsAtHead?: string | null
}

function delegatedByShard(facts: MergeFacts): number | null {
  if (!facts.shardActive || facts.shardUnder === null)
    return null
  return facts.decisions.some(decision => decision.decisionId === facts.shardUnder) ? facts.shardUnder : null
}

function meetsAny(file: string, globs: readonly string[]): boolean {
  return globs.some(glob => matchGlob(glob, file))
}

function reachesRisk(file: string, level: string): boolean {
  const at = RISK_LEVELS.findIndex(candidate => candidate === level)
  return at !== -1 && RISK_LEVELS.indexOf(riskOf(file).level) <= at
}

function denied(rule: AuthorityRule, detail: string): MergeVerdict {
  return { kind: 'denied', rule, detail }
}

export function pathWithoutMatrix(body: string, files: readonly string[]): string | undefined {
  return MATRIX_COUNT_LINE.test(body) ? undefined : files.find(file => MATRIX_REQUIRED_UNDER.some(root => file.startsWith(root)))
}

export function reservationOf(cardId: number, description: string): boolean {
  return new RegExp(`#${cardId} reserved(?!\\w)`).test(description)
}

interface ShardMark {
  kind: string
  globs: string[]
  value: string
}

type ShardMarks = { kind: 'read', marks: ShardMark[] } | { kind: 'unread', reason: string }

function cellsOf(line: string): string[] {
  return line.split('|').slice(1, -1).map(cell => cell.trim())
}

function shardMarksOf(ownerMergesText: string): ShardMarks {
  const lines = ownerMergesText.split('\n').map(line => line.trim())
  const header = lines.findIndex(line => line.startsWith(OWNER_KINDS_HEADER))
  if (header === -1)
    return { kind: 'unread', reason: `${OWNER_MERGES} has no table of kinds` }
  const columns = cellsOf(lines[header]!)
  const column = columns.indexOf(MERGES_UNDER_A_SHARD)
  if (column === -1)
    return { kind: 'unread', reason: `the table of kinds in ${OWNER_MERGES} has no column «${MERGES_UNDER_A_SHARD}»` }
  const body = lines.slice(header + 2)
  const end = body.findIndex(line => !line.startsWith('|'))
  const rows = (end === -1 ? body : body.slice(0, end)).map(cellsOf)
  const ragged = rows.find(cells => cells.length !== columns.length)
  if (ragged !== undefined)
    return { kind: 'unread', reason: `the row ${ragged[0] ?? ''} of the table of kinds in ${OWNER_MERGES} has ${ragged.length} cells, its header ${columns.length}` }
  return { kind: 'read', marks: rows.map(cells => ({ kind: cells[0]!, globs: [...cells[1]!.matchAll(/`([^`]+)`/g)].map(match => match[1]!), value: cells[column]! })) }
}

function noShardMerge(facts: MergeFacts): MergeVerdict | null {
  const read = shardMarksOf(facts.ownerMergesText)
  if (read.kind === 'unread')
    return denied('owner_merges_unread', `${read.reason}; whether a kind merges under a shard is unknown, so the pull request stays the owner's`)
  for (const mark of read.marks) {
    const file = facts.files.find(candidate => meetsAny(candidate, mark.globs))
    if (file === undefined)
      continue
    const merges = MERGES_UNDER_A_SHARD_VALUES[mark.value]
    if (merges === undefined)
      return denied('owner_merges_unread', `changes ${file} (${mark.kind}), whose «${MERGES_UNDER_A_SHARD}» is «${mark.value}», neither yes nor no, so it stays the owner's`)
    if (!merges)
      return denied('no_shard_merge', `changes ${file} (${mark.kind}), which does not merge under a shard or a decision, and stays the owner's`)
  }
  return null
}

function changesOwnerMerges(facts: MergeFacts): MergeVerdict | null {
  return facts.files.includes(OWNER_MERGES)
    ? denied('no_shard_merge', `changes ${OWNER_MERGES}, which draws the owner's boundaries and stays the owner's under every shard whatever either table says`)
    : null
}

const RUNS_NOTHING = /^(?:scripts\/tests|tests|e2e)\/|\.md$/
const GENERATED_PATH_SET: ReadonlySet<string> = new Set(Object.values(GENERATED_FILES).map(row => row.path))
const HUNK_START = /^(?=@@ )/m
const EXCLUDED_COMMANDS = 'excludedCommands'
const EXCLUDED_ENTRY = 'excludedCommands entry'
const STRING_LITERAL = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g
const ARRAY_PUNCTUATION_ONLY = /^[[\]\s,()]*$/
const CHILD_PROCESS_IMPORT = 'an import of child_process'
const FROM_CHILD_PROCESS = /\bfrom\s*["'](?:node:)?child_process["']/g
const BARE_CHILD_PROCESS_IMPORT = /\bimport\s*["'](?:node:)?child_process["']/
const IMPORT_KEYWORD = 'import'
const TYPE_ONLY_CLAUSE = /^type[\s{*]/
const SIDE_EFFECT_IMPORT = '*side-effect'
const UNSANDBOXED_LINE_FORMS: readonly { form: string, line: RegExp }[] = [
  { form: 'allowUnsandboxedCommands other than false', line: /allowUnsandboxedCommands(?!["']?\s*[:=]\s*false\b)/ },
  { form: 'dangerouslyDisableSandbox', line: /dangerouslyDisableSandbox/ },
  { form: CHILD_PROCESS_IMPORT, line: /child_process/ },
]
const SPAWN_CALL = 'a spawn call'
const COMMAND_NAMES: ReadonlySet<string> = new Set(['execFileSync', 'execFile', 'execSync', 'exec', 'spawnSync', 'spawn', 'fork'])
const CALL_SITE = /(?<![\w$.])(?<callee>[\w$]+)\s*(?:\.\s*(?<member>[\w$]+)\s*)?\(/g
const MODULE_BINDINGS: ReadonlySet<string> = new Set(['*', 'default'])
const DATA_WITHOUT_COMMANDS = /^(?:contract|declarations)\/.+\.json$/
const WEIGHTS_TABLE = /^\s*\{(?:\s*"[\w-]+(?:\/[\w-][\w.-]*)*\.test\.ts"\s*:\s*-?\d+(?:\.\d+)?\s*(?:,(?!\s*\})|(?=\})))*\}\s*$/

type PatchSide = '-' | '+'

interface ImportBinding {
  imported: string
  local: string
}

function callsCommand(text: string, bindings: readonly ImportBinding[]): boolean {
  for (const match of text.matchAll(CALL_SITE)) {
    const { callee, member } = match.groups as { callee: string, member?: string }
    const binding = bindings.find(entry => entry.local === callee)
    if (binding === undefined)
      continue
    if (member === undefined ? COMMAND_NAMES.has(binding.imported) : MODULE_BINDINGS.has(binding.imported) && COMMAND_NAMES.has(member))
      return true
  }
  return false
}

interface CommandCall {
  form: string
  text: string
  line: string
}

function callKey(call: CommandCall): string {
  return `${call.form}\u0000${call.text}`
}

function closesOnItsLine({ line }: CommandCall): boolean {
  const bare = line.replace(STRING_LITERAL, '')
  const open = [...bare].reduce((depth, char) => '(['.includes(char) ? depth + 1 : ')]'.includes(char) ? Math.max(0, depth - 1) : depth, 0)
  return open === 0 && !/["'`]|\/[/*]|[:=]$/.test(bare)
}

function bracketDepthChange(text: string): number {
  const bare = text.replace(STRING_LITERAL, '')
  return [...bare].reduce((depth, char) => depth + (char === '[' ? 1 : char === ']' ? -1 : 0), 0)
}

function entriesOf(segment: string): string[] {
  const literals = segment.match(STRING_LITERAL)
  if (literals !== null)
    return literals
  const bare = segment.trim().replace(/,$/, '')
  return ARRAY_PUNCTUATION_ONLY.test(bare) ? [] : [bare]
}

function callsOnSide(hunk: string, side: PatchSide, bindings: readonly ImportBinding[]): CommandCall[] {
  const calls: CommandCall[] = []
  let depth = 0
  let keyAwaitsArray = false
  for (const line of hunk.split('\n').slice(1)) {
    const mark = line[0]
    if (mark !== ' ' && mark !== side)
      continue
    const own = mark === side
    const text = line.slice(1)
    const trimmed = text.trim()
    if (own) {
      const importLine = new RegExp(FROM_CHILD_PROCESS.source).test(text) || BARE_CHILD_PROCESS_IMPORT.test(text)
      calls.push(...UNSANDBOXED_LINE_FORMS.filter(({ form, line: pattern }) => pattern.test(text) && !(importLine && form === CHILD_PROCESS_IMPORT)).map(({ form }) => ({ form, text: trimmed, line: trimmed })))
      if (callsCommand(text, bindings))
        calls.push({ form: SPAWN_CALL, text: trimmed, line: trimmed })
    }
    let inside: string | undefined
    if (depth > 0) {
      inside = text
    }
    else {
      const key = text.indexOf(EXCLUDED_COMMANDS)
      if (key !== -1) {
        if (own)
          calls.push({ form: EXCLUDED_COMMANDS, text: trimmed, line: trimmed })
        const rest = text.slice(key + EXCLUDED_COMMANDS.length)
        const open = rest.indexOf('[')
        keyAwaitsArray = open === -1 && /^["']?\??\s*(?:[:=]\s*)?$/.test(rest)
        inside = open === -1 ? undefined : rest.slice(open)
      }
      else if (keyAwaitsArray && trimmed.startsWith('[')) {
        keyAwaitsArray = false
        inside = trimmed
      }
      else if (trimmed !== '') {
        keyAwaitsArray = false
      }
    }
    if (inside === undefined)
      continue
    if (own)
      calls.push(...entriesOf(inside).map(entry => ({ form: EXCLUDED_ENTRY, text: entry, line: trimmed })))
    depth = Math.max(0, depth + bracketDepthChange(inside))
  }
  return calls
}

function sideText(hunk: string, side: PatchSide): string {
  return hunk.split('\n').slice(1).filter(line => line[0] === ' ' || line[0] === side).map(line => line.slice(1)).join('\n')
}

function importBindingsOf(clause: string): ImportBinding[] {
  const bindings: ImportBinding[] = []
  const named = /\{(?<names>[^}]*)\}/.exec(clause)
  for (const entry of (named?.groups?.names ?? '').split(',')) {
    const name = entry.trim()
    if (name !== '' && !name.startsWith('type ')) {
      const [imported, local] = name.split(/\s+as\s+/).map(part => part.trim())
      bindings.push({ imported: imported!, local: local ?? imported! })
    }
  }
  const outside = clause.replace(/\{[^}]*\}/, '')
  const namespace = /\*\s*as\s+(?<local>[\w$]+)/.exec(outside)
  if (namespace !== null)
    bindings.push({ imported: '*', local: namespace.groups!.local! })
  const fallback = /^\s*(?<local>[\w$]+)\s*(?:,|$)/.exec(outside)
  if (fallback !== null)
    bindings.push({ imported: 'default', local: fallback.groups!.local! })
  return bindings
}

function childProcessBindingsOn(hunks: readonly string[], side: PatchSide): (ImportBinding & { clause: string })[] {
  const bindings: (ImportBinding & { clause: string })[] = []
  for (const hunk of hunks) {
    const text = sideText(hunk, side)
    for (const match of text.matchAll(FROM_CHILD_PROCESS)) {
      const head = text.slice(0, match.index)
      const start = head.lastIndexOf(IMPORT_KEYWORD)
      const clause = start === -1 ? '' : head.slice(start + IMPORT_KEYWORD.length).trim()
      if (!TYPE_ONLY_CLAUSE.test(clause))
        bindings.push(...importBindingsOf(clause).map(binding => ({ ...binding, clause })))
    }
  }
  return bindings
}

function childProcessImportsOn(hunks: readonly string[], side: PatchSide): CommandCall[] {
  const named = childProcessBindingsOn(hunks, side).map(({ imported, clause }) => ({ form: CHILD_PROCESS_IMPORT, text: imported, line: clause }))
  const bare = hunks.filter(hunk => BARE_CHILD_PROCESS_IMPORT.test(sideText(hunk, side)))
  return [...named, ...bare.map(() => ({ form: CHILD_PROCESS_IMPORT, text: SIDE_EFFECT_IMPORT, line: SIDE_EFFECT_IMPORT }))]
}

function unpairedCalls<Call extends CommandCall>(calls: readonly Call[], others: readonly CommandCall[], keyOf: (call: CommandCall) => string): Call[] {
  const held = new Map<string, number>()
  for (const other of others)
    held.set(keyOf(other), (held.get(keyOf(other)) ?? 0) + 1)
  return calls.filter((call) => {
    const left = held.get(keyOf(call)) ?? 0
    held.set(keyOf(call), left - 1)
    return left <= 0
  })
}

function unpairedInFile(patch: string, side: PatchSide): CommandCall[] {
  const hunks = patch.split(HUNK_START).filter(hunk => hunk.startsWith('@@'))
  const otherSide = side === '+' ? '-' : '+'
  const importedOnOther = new Set(childProcessImportsOn(hunks, otherSide).map(({ text }) => text))
  const callsOn = (at: PatchSide): CommandCall[] => hunks.flatMap(hunk => callsOnSide(hunk, at, childProcessBindingsOn(hunks, at)))
  return [...childProcessImportsOn(hunks, side).filter(({ text }) => !importedOnOther.has(text)), ...unpairedCalls(callsOn(side), callsOn(otherSide), callKey)]
}

function unsandboxedCommand(facts: MergeFacts): MergeVerdict | null {
  const weightsTableOnly = facts.files.length === 1 && facts.files[0] === WEIGHTS_PATH && WEIGHTS_TABLE.test(facts.weightsAtHead ?? '')
  const judged = facts.patched.filter(({ filename }) => !(RUNS_NOTHING.test(filename) || GENERATED_PATH_SET.has(filename) || judgedBySource(filename) || (weightsTableOnly && filename === WEIGHTS_PATH)))
  const unread = judged.find(({ filename, patch, additions }) => patch === undefined && additions !== 0 && !DATA_WITHOUT_COMMANDS.test(filename))
  if (unread !== undefined)
    return denied('unsandboxed_command', `GitHub gives no patch for ${unread.filename}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`)
  const unpairedOn = (side: PatchSide): (CommandCall & { filename: string })[] => judged.flatMap(({ filename, patch = '' }) => unpairedInFile(patch, side).map(call => ({ ...call, filename })))
  const call = unpairedCalls(unpairedOn('+'), unpairedOn('-').filter(closesOnItsLine), moved => `${callKey(moved)}\u0000${moved.line}`)[0]
  return call === undefined ? null : denied('unsandboxed_command', `the diff of ${call.filename} adds ${call.form} (${call.text}) that no line removed in the same diff holds: a command outside the sandbox stays the owner's under every shard and every decision`)
}

const RATCHET_RECORD = 'contract/ratchet.json'
const BUS_ADAPTER_SUITE = 'contract/bus-adapter-suite.json'
const RATCHET_NUMBER = /^[+-]\s*"(?<key>[^"]+)":\s*(?<value>\d+),?\s*$/
function adapterSuiteGrows(facts: MergeFacts): MergeVerdict | null {
  if (!facts.files.includes(BUS_ADAPTER_SUITE))
    return null
  const patch = facts.patched.find(({ filename }) => filename === BUS_ADAPTER_SUITE)?.patch
  if (patch === undefined)
    return denied('ratchet_grows', `GitHub gives no patch for ${BUS_ADAPTER_SUITE}, so whether it admits a file to the adapter-contract suite is unknown, and it stays the owner's`)
  const added = listEntriesAddedBy(patch)
  return added.length === 0 ? null : denied('ratchet_grows', `the diff of ${BUS_ADAPTER_SUITE} adds ${added.join(', ')} to the adapter-contract suite, which gate:bus does not count: a file joins it only by the owner's decision`)
}

function ratchetGrowthIn(patch: string): string | undefined {
  const lines = patch.split('\n')
  const lowered = new Map(lines.filter(line => line.startsWith('-')).flatMap((line) => {
    const groups = RATCHET_NUMBER.exec(line)?.groups
    return groups === undefined ? [] : [[groups.key!, Number(groups.value)] as const]
  }))
  for (const line of lines.filter(candidate => candidate.startsWith('+'))) {
    const groups = RATCHET_NUMBER.exec(line)?.groups
    if (groups === undefined)
      return `adds the line ${line}, which is not one key and one number`
    const held = lowered.get(groups.key!)
    if (held === undefined)
      return `adds ${groups.key}`
    if (Number(groups.value) > held)
      return `raises ${groups.key} from ${held} to ${groups.value}`
  }
  return undefined
}

function ratchetGrows(facts: MergeFacts): MergeVerdict | null {
  if (!facts.files.includes(RATCHET_RECORD))
    return null
  const patch = facts.patched.find(({ filename }) => filename === RATCHET_RECORD)?.patch
  if (patch === undefined)
    return denied('ratchet_grows', `GitHub gives no patch for ${RATCHET_RECORD}, so whether it grows is unknown, and it stays the owner's`)
  const growth = ratchetGrowthIn(patch)
  return growth === undefined ? null : denied('ratchet_grows', `the diff of ${RATCHET_RECORD} ${growth}: its growth stays the owner's under every shard and every decision`)
}

const measuredAgainstMain = (file: string): boolean => file === RATCHET_RECORD || file.startsWith(`${DERIVED_REGISTRY.moduleDeclarations}/`)

export function mainAdvanceToUpdateFirst(files: readonly string[], mainSince: readonly string[]): string[] {
  return files.some(file => isRegisteredDerived(file) || measuredAgainstMain(file)) ? mainSince.filter(measuredAgainstMain) : []
}

const KNOWN_VIOLATIONS_RECORD = GENERATED_FILES.knownViolations.path
const VIOLATION_FIELD = /^\s*"(?<field>from|to|name|cycle|via)":\s*(?:"(?<value>[^"]*)")?/

type ViolationField = 'from' | 'to' | 'name'

interface SeenViolation {
  from?: string
  to?: string
  name?: string
  own: string | undefined
}

function seenViolationsOf(hunk: string, side: PatchSide): SeenViolation[] | string {
  const seen: SeenViolation[] = []
  let current: SeenViolation | undefined
  const close = (): void => {
    if (current !== undefined)
      seen.push(current)
    current = undefined
  }
  for (const line of hunk.split('\n').slice(1)) {
    if (line[0] !== ' ' && line[0] !== side)
      continue
    const groups = VIOLATION_FIELD.exec(line.slice(1))?.groups
    if (groups === undefined)
      continue
    const own = line[0] === side ? line.slice(1).trim() : undefined
    if (groups.field === 'cycle' || groups.field === 'via') {
      if (own !== undefined)
        return `adds the line ${own}, a cycle or a via this rule does not read`
      continue
    }
    const field = groups.field as ViolationField
    if (current?.[field] !== undefined || (field === 'from' && current !== undefined))
      close()
    current = { ...(current ?? { own: undefined }), [field]: groups.value ?? '' }
    current.own ??= own
    if (field === 'name')
      close()
  }
  close()
  return seen
}

function sameViolation(added: SeenViolation, removed: SeenViolation, nameUnseen: boolean): boolean {
  return added.from === removed.from && added.to === removed.to && (added.name === removed.name || (nameUnseen && (added.name === undefined || removed.name === undefined)))
}

function knownViolationGrowthIn(patch: string): string | undefined {
  const hunks = patch.split(HUNK_START).filter(hunk => hunk.startsWith('@@'))
  const sides = hunks.map(hunk => ({ removed: seenViolationsOf(hunk, '-'), added: seenViolationsOf(hunk, '+') }))
  const unread = sides.find(side => typeof side.added === 'string')?.added
  if (typeof unread === 'string')
    return unread
  const removed = sides.flatMap(side => typeof side.removed === 'string' ? [] : side.removed)
  const added = sides.flatMap(side => typeof side.added === 'string' ? [] : side.added)
  const partial = added.find(violation => violation.own !== undefined && (violation.from === undefined || violation.to === undefined))
  if (partial !== undefined)
    return `adds the line ${partial.own}, whose entry the diff does not show with its from and to`
  const consume = (violation: SeenViolation, nameUnseen: boolean): boolean => {
    const at = removed.findIndex(candidate => sameViolation(violation, candidate, nameUnseen))
    if (at !== -1)
      removed.splice(at, 1)
    return at !== -1
  }
  const unmatched = added.filter(violation => !consume(violation, false))
  const grown = unmatched.find(violation => !consume(violation, true))
  return grown === undefined ? undefined : `adds the known violation ${grown.from} -> ${grown.to} under ${grown.name ?? 'a rule outside the diff'}`
}

function knownViolationsGrow(facts: MergeFacts): MergeVerdict | null {
  if (!facts.files.includes(KNOWN_VIOLATIONS_RECORD))
    return null
  const patch = facts.patched.find(({ filename }) => filename === KNOWN_VIOLATIONS_RECORD)?.patch
  if (patch === undefined)
    return denied('known_violations_grow', `GitHub gives no patch for ${KNOWN_VIOLATIONS_RECORD}, so whether it grows is unknown, and it stays the owner's`)
  const growth = knownViolationGrowthIn(patch)
  return growth === undefined ? null : denied('known_violations_grow', `the diff of ${KNOWN_VIOLATIONS_RECORD} ${growth}: a new dependency violation stays the owner's under every shard and every decision (D-536)`)
}

function reserved(facts: MergeFacts): MergeVerdict | null {
  const kinds = readOwnerMergeKinds(facts.ownerMergesText)
  const releaseTitle = kinds.find(kind => kind.kind === RELEASE_KIND)?.title ?? null
  if (VERSION_BRANCH.test(facts.headRef) || (releaseTitle !== null && facts.title === releaseTitle))
    return denied('version_pr', `${facts.headRef} is a version pull request and stays the owner's`)
  const ownersUnderEveryShard = reservedCardOf(facts) ?? changesOwnerMerges(facts) ?? noShardMerge(facts) ?? ratchetGrows(facts) ?? adapterSuiteGrows(facts) ?? knownViolationsGrow(facts) ?? unsandboxedCommand(facts)
  if (ownersUnderEveryShard !== null || delegatedByShard(facts) !== null)
    return ownersUnderEveryShard
  if (facts.windowShard !== null)
    return null
  for (const row of ownerPathsOf(facts.ownerMergesText).byRisk) {
    const file = facts.files.find(candidate => reachesRisk(candidate, row.level) && meetsAny(candidate, row.globs))
    if (file !== undefined)
      return denied('owner_by_risk', `changes ${file}, owner by risk ${row.level}, and stays the owner's`)
  }
  return null
}

function reservedCardOf(facts: MergeFacts): MergeVerdict | null {
  if (reservationOf(facts.cardId, facts.description))
    return denied('reserved', `card #${facts.cardId} is reserved for the owner`)
  const reserving = facts.decisions.find(decision => reservationOf(facts.cardId, decision.text))
  if (reserving !== undefined)
    return denied('reserved', `D-${reserving.decisionId} reserves card #${facts.cardId} for the owner`)
  return null
}

function ownerPathOf(facts: MergeFacts): string | undefined {
  const globs = ownerPathsOf(facts.ownerMergesText).globs
  return facts.files.find(file => meetsAny(file, globs))
}

export function mergePolicy(facts: MergeFacts): MergeVerdict {
  const reservation = reserved(facts)
  if (reservation !== null)
    return reservation
  const card = readBodyCard(facts.description)
  if (card.kind === 'refused')
    return denied('decision_unread', `the first line of the description is not a card: ${card.reason}`)
  if (card.card.id !== facts.cardId)
    return denied('decision_unread', `the description names card #${card.card.id}, the task is for #${facts.cardId}`)
  const { decision } = card.card
  if (decision === 'none')
    return denied('decision_unread', `card #${facts.cardId} is ${decision}, neither auto nor owner`)
  const unmatrixed = pathWithoutMatrix(facts.description, facts.files)
  if (unmatrixed !== undefined)
    return denied('no_matrix_count_line', `changes ${unmatrixed} and its description has no code matrix count line ■ n □ n · n (architecture/code-matrix.md)`)
  const ownerPath = ownerPathOf(facts)
  if (decision === 'auto' && ownerPath === undefined)
    return { kind: 'allowed', rule: 'auto', detail: `card #${facts.cardId} is auto and no file meets an owner path` }
  const why = ownerPath === undefined ? `card #${facts.cardId} is ${decision}` : `changes ${ownerPath}, an owner path`
  const under = delegatedByShard(facts)
  if (under !== null)
    return { kind: 'allowed', rule: 'owner_under_shard', detail: `${why}; an unspent shard under D-${under}, in force, covers its card or pull request` }
  if (facts.shardActive)
    return { kind: 'allowed', rule: 'owner_under_shard', detail: `${why}; an unspent shard of its run, card or pull request covers it` }
  if (facts.windowShard !== null)
    return { kind: 'allowed', rule: 'owner_under_shard', detail: `${why}; the window shard ${facts.windowShard} covers it until its term` }
  if (!facts.decisions.some(entry => entry.decisionId === OWNER_PR_MERGED_BY_THE_BUS))
    return denied('owner_without_shard', `${why}, no unspent shard of its run, card or pull request covers it and D-${OWNER_PR_MERGED_BY_THE_BUS} is not in force`)
  const r1 = facts.files.find(file => riskOf(file).level === OWNER_EVEN_UNDER_THE_DECISION)
  if (r1 !== undefined)
    return denied('r1', `${why}; ${r1} is ${OWNER_EVEN_UNDER_THE_DECISION} and stays the owner's under D-${OWNER_PR_MERGED_BY_THE_BUS}`)
  return { kind: 'allowed', rule: 'owner_by_decision', detail: `${why}; under D-${OWNER_PR_MERGED_BY_THE_BUS} a pass and green CI merge it without a shard` }
}

export const CLOSE_RULES = ['version_pr', 'not_open', 'no_card', 'other_card', 'merge_leased'] as const
export const RETRIED_CLOSE_RULES: ReadonlySet<CloseRule> = new Set(['merge_leased'])

export type CloseRule = typeof CLOSE_RULES[number]

export type CloseVerdict
  = | { kind: 'allowed', rule: 'card_pr', detail: string }
    | { kind: 'denied', rule: CloseRule, detail: string }

export interface CloseFacts {
  pr: number
  state: string
  headRef: string
  body: string
  cardId: number
  mergeLeased: boolean
}

export function closePolicy(facts: CloseFacts): CloseVerdict {
  if (VERSION_BRANCH.test(facts.headRef))
    return { kind: 'denied', rule: 'version_pr', detail: `PR #${facts.pr} on ${facts.headRef} is the version pull request and stays the owner's` }
  if (facts.state !== 'open')
    return { kind: 'denied', rule: 'not_open', detail: `PR #${facts.pr} is ${facts.state}, not open` }
  const card = readBodyCard(facts.body)
  if (card.kind === 'refused')
    return { kind: 'denied', rule: 'no_card', detail: `PR #${facts.pr} names no card on the first line of its description (${card.reason}) and stays the owner's` }
  if (card.card.id !== facts.cardId)
    return { kind: 'denied', rule: 'other_card', detail: `PR #${facts.pr} is the pull request of card #${card.card.id}, not #${facts.cardId}` }
  if (facts.mergeLeased)
    return { kind: 'denied', rule: 'merge_leased', detail: `PR #${facts.pr} is under a live merge lease` }
  return { kind: 'allowed', rule: 'card_pr', detail: `PR #${facts.pr} is the pull request of card #${card.card.id}, open and under no merge lease` }
}

export const REOPEN_RULES = ['version_pr', 'not_closed', 'merged', 'no_card', 'other_card', 'card_ended'] as const
export const ENDED_CARD_STATES: ReadonlySet<string> = new Set([MERGED_CARD, CLOSED_CARD, DROPPED_CARD])

export type ReopenRule = typeof REOPEN_RULES[number]

export type ReopenVerdict
  = | { kind: 'allowed', rule: 'card_pr', detail: string }
    | { kind: 'denied', rule: ReopenRule, detail: string }

export interface ReopenFacts {
  pr: number
  state: string
  merged: boolean
  headRef: string
  body: string
  cardId: number
  cardState: string | null
}

export function reopenPolicy(facts: ReopenFacts): ReopenVerdict {
  if (VERSION_BRANCH.test(facts.headRef))
    return { kind: 'denied', rule: 'version_pr', detail: `PR #${facts.pr} on ${facts.headRef} is the version pull request and stays the owner's` }
  if (facts.merged)
    return { kind: 'denied', rule: 'merged', detail: `PR #${facts.pr} is merged; a merged pull request is not reopened` }
  if (facts.state !== 'closed')
    return { kind: 'denied', rule: 'not_closed', detail: `PR #${facts.pr} is ${facts.state}, not closed` }
  const card = readBodyCard(facts.body)
  if (card.kind === 'refused')
    return { kind: 'denied', rule: 'no_card', detail: `PR #${facts.pr} names no card on the first line of its description (${card.reason}) and stays the owner's` }
  if (card.card.id !== facts.cardId)
    return { kind: 'denied', rule: 'other_card', detail: `PR #${facts.pr} is the pull request of card #${card.card.id}, not #${facts.cardId}` }
  if (facts.cardState !== null && ENDED_CARD_STATES.has(facts.cardState))
    return { kind: 'denied', rule: 'card_ended', detail: `card #${facts.cardId} is ${facts.cardState} in the bus, so nothing would close PR #${facts.pr} again` }
  return { kind: 'allowed', rule: 'card_pr', detail: `PR #${facts.pr} is the closed unmerged pull request of card #${facts.cardId}, which the bus holds live` }
}

export type CardPrRule = 'version_pr' | 'not_open' | 'no_card'

export type CardPrVerdict
  = | { kind: 'allowed', rule: 'card_pr', cardId: number, detail: string }
    | { kind: 'denied', rule: CardPrRule, detail: string }

export interface CardPrFacts {
  pr: number
  state: string
  headRef: string
  body: string
}

export function cardPrPolicy(facts: CardPrFacts): CardPrVerdict {
  if (VERSION_BRANCH.test(facts.headRef))
    return { kind: 'denied', rule: 'version_pr', detail: `PR #${facts.pr} on ${facts.headRef} is the version pull request and stays the owner's` }
  if (facts.state !== 'open')
    return { kind: 'denied', rule: 'not_open', detail: `PR #${facts.pr} is ${facts.state}, not open` }
  const card = readBodyCard(facts.body)
  if (card.kind === 'refused')
    return { kind: 'denied', rule: 'no_card', detail: `PR #${facts.pr} names no card on the first line of its description (${card.reason}) and stays the owner's` }
  return { kind: 'allowed', rule: 'card_pr', cardId: card.card.id, detail: `PR #${facts.pr} is the open pull request of card #${card.card.id}` }
}

export function pastRoundLimit(detail: string, decisionId: number, pr: number, head: string): MergeVerdict & { kind: 'allowed' } {
  return { kind: 'allowed', rule: 'owner_after_round_limit', detail: `${detail}; past the review round limit D-${decisionId} names PR #${pr} at ${head}` }
}

const YIELDS_TO_THE_OWNER_DECISION: ReadonlySet<AuthorityRule> = new Set(['owner_by_risk', 'owner_without_shard', 'r1'])

export function underOwnerDecision(verdict: MergeVerdict, decisionId: number, pr: number, head: string): MergeVerdict {
  if (verdict.kind === 'denied' && !YIELDS_TO_THE_OWNER_DECISION.has(verdict.rule))
    return verdict
  return pastRoundLimit(verdict.detail, decisionId, pr, head)
}

export const WITNESS_REASON = 'witness'
export const GREEN = 'green'
export const RED = 'red'
export const UNCHECKED = 'unchecked'

const CREATES_LINE = /^creates:(.*)$/m
const BACKTICKED = /`([^`]+)`/g
const EXITS_ONE_ON_HEAD_ZERO_ON_BASE = /\bexits 1 on (?:the )?head,? and (?:exits )?0 on (?:the )?(?:base|main)\b/i
const NEGATION = /^!\s+/

export type WitnessVerdict = typeof GREEN | typeof RED | typeof UNCHECKED

const STORED_VERDICTS: ReadonlySet<unknown> = new Set([GREEN, RED, UNCHECKED])

function storedVerdict(stored: unknown): WitnessVerdict {
  return STORED_VERDICTS.has(stored) ? stored as WitnessVerdict : RED
}

export interface CardWitnesses {
  acceptance: Witness[]
  invariants: Witness[]
}

export interface WitnessSubject extends CardWitnesses {
  cardId: number
  cardBody: string
  creates: string[]
}

export function cardCreatesOf(body: string): string[] {
  return createdPaths((CREATES_LINE.exec(body)?.[1] ?? '').split(',').map(entry => entry.trim()).filter(entry => entry !== ''))
}

export interface WitnessRecord {
  verdict: WitnessVerdict
  base: string
  detail: string
}

export interface WitnessReads {
  ofCard: (db: DatabaseSync, cardId: number, query: { types: readonly string[], head?: string, newestFirst: true }) => readonly { data: Record<string, unknown> | null }[]
  mergeRecordOf: (db: DatabaseSync, pr: number) => Record<string, unknown> | null
}
type CardEventReads = Pick<WitnessReads, 'ofCard'>

function commandsOf(item: string): string[] {
  return [...item.matchAll(BACKTICKED)].map(match => match[1]!.trim()).filter(command => command !== '')
}

function failsOnHeadPassesOnBase(item: string): boolean {
  return EXITS_ONE_ON_HEAD_ZERO_ON_BASE.test(item.replace(BACKTICKED, ''))
}

function negated(commands: readonly string[]): string {
  const [only] = commands
  if (commands.length === 1 && NEGATION.test(only!))
    return only!.replace(NEGATION, '')
  return commands.length === 1 ? `! ${only!}` : `! { ${commands.join(' && ')}; }`
}

export function cardWitnessesOf(body: string): CardWitnesses {
  const judged = judgedFieldWitnessesOf(body)
  if (judged !== null)
    return judged
  const items = witnessesOf(body).filter(item => commandsOf(item).length > 0)
  const byExit = items.filter(failsOnHeadPassesOnBase)
  const rest = items.filter(item => !byExit.includes(item))
  return {
    acceptance: [
      ...rest.filter(isChangeWitness).map(item => ({ criterion: item, command: commandsOf(item).join(' && ') })),
      ...byExit.map(item => ({ criterion: item, command: negated(commandsOf(item)) })),
    ],
    invariants: rest.filter(item => !isChangeWitness(item)).flatMap(item => commandsOf(item).map(command => ({ criterion: item, command }))),
  }
}

function latestAdmissionWithText(db: DatabaseSync, reads: CardEventReads, cardId: number): { bodySha: string, text: string } | null {
  for (const { data } of reads.ofCard(db, cardId, { types: [CARD_ADMITTED], newestFirst: true })) {
    if (typeof data?.bodySha === 'string' && typeof data.text === 'string')
      return { bodySha: data.bodySha, text: data.text }
  }
  return null
}

export function witnessSubjectOf(db: DatabaseSync, reads: CardEventReads, cardId: number): WitnessSubject | null {
  const admission = latestAdmissionWithText(db, reads, cardId)
  if (admission === null)
    return null
  const witnesses = cardWitnessesOf(admission.text)
  return witnesses.acceptance.length + witnesses.invariants.length === 0 ? null : { cardId, cardBody: admission.bodySha, creates: cardCreatesOf(admission.text), ...witnesses }
}

export function cardWitnessRunsOf(db: DatabaseSync, reads: CardEventReads, cardId: number): string[] {
  const subject = witnessSubjectOf(db, reads, cardId)
  return subject === null ? [] : [...subject.acceptance, ...subject.invariants].map(witness => witness.command)
}

export interface WitnessDenial {
  detail: string
  base: string | null
}

export function witnessRecordOf(db: DatabaseSync, reads: CardEventReads, cardId: number, head: string, base: string | null, cardBody: string): WitnessRecord | null {
  const payload = reads.ofCard(db, cardId, { types: [WITNESS_RECORDED], head, newestFirst: true })
    .map(row => row.data ?? {})
    .find(data => data.cardBody === cardBody && (base === null || data.base === base))
  if (payload === undefined)
    return null
  return { verdict: storedVerdict(payload.verdict), base: String(payload.base ?? ''), detail: String(payload.detail ?? '') }
}

function recordDenial(db: DatabaseSync, reads: CardEventReads, subject: WitnessSubject, head: string, base: string | null): WitnessDenial | null {
  const record = witnessRecordOf(db, reads, subject.cardId, head, base, subject.cardBody)
  const where = base === null ? '' : ` on the base ${base}`
  if (record === null)
    return { detail: `no ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head}${where} under card body ${subject.cardBody}: the witness node has not run every card witness red on the base and green on this head`, base }
  if (record.verdict === UNCHECKED)
    return { detail: `the ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head} on the base ${record.base} under card body ${subject.cardBody} could not check, so nothing passed: ${record.detail}`, base }
  if (record.verdict !== GREEN)
    return { detail: `the ${WITNESS_RECORDED} for card #${subject.cardId} at head ${head} on the base ${record.base} under card body ${subject.cardBody} is red: ${record.detail}`, base }
  return null
}

function noHeld(cardId: number, what: 'head' | 'base'): WitnessDenial {
  return { detail: `card #${cardId} declares witnesses and the task names no ${what} to hold a witness record for`, base: null }
}

export function witnessDenial(db: DatabaseSync, reads: CardEventReads, cardId: number, head: string | null, base: string | null): WitnessDenial | null {
  const subject = witnessSubjectOf(db, reads, cardId)
  if (subject === null)
    return null
  if (head === null)
    return noHeld(cardId, 'head')
  if (base === null)
    return noHeld(cardId, 'base')
  return recordDenial(db, reads, subject, head, base)
}

export function closeWitnessDenial(db: DatabaseSync, reads: WitnessReads, cardId: number, pr: number | null, head: string | null): WitnessDenial | null {
  const subject = witnessSubjectOf(db, reads, cardId)
  if (subject === null)
    return null
  if (head === null)
    return noHeld(cardId, 'head')
  const merge = pr === null ? null : reads.mergeRecordOf(db, pr)
  if (merge === null)
    return recordDenial(db, reads, subject, head, null)
  return typeof merge.witnessBase === 'string' ? recordDenial(db, reads, subject, head, merge.witnessBase) : null
}
