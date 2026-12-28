import type { OwnerDecision } from '../../core/decisions/decision-tables.js'
import type { DecisionsDisk } from '../../ports/decisions-disk.js'
import type { DecisionTails } from './decisions.js'
import { quotedWords, STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { boundText, calendarTerm, decisionsRefusals, hasNoEnd, noEndRefusal, OWNER_SOURCE, parseDecisions, PREFIX, writtenLine } from './decisions.js'

export { STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'

export const ADD_COMMAND = pnpmCommand('decisions:add')
export const FILE_FLAG = '--file'
export const SUPERSEDES_FLAG = '--supersedes'
export const CARD_FLAG = '--card'
export const RELEASE_FLAG = '--release'
export const UNTIL_FLAG = '--until'
export const USAGE = `usage: ${ADD_COMMAND} [--file <owner-decisions.md>] [--supersedes D-M]... [--card #N]... [--release <plan id>] [--until <YYYY-MM-DDTHH:MMZ>] [--standing] "[owner] <decision>"`

const SOURCE_TAG = /^\[[^\]]*\]/
const DECISION_REFERENCE = /^D-([1-9]\d*)$/
export const CARD_REFERENCE = /^#?([1-9]\d*)$/
const UNTIL_VALUE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z$/
const RELEASE_VALUE = /^\w[\w.-]*$/
const PLAIN_ARGUMENT = /^[\w./:=-]+$/

export interface DecisionsAddDeps extends DecisionsDisk {
  decisions: string
  now: () => Date
  record: (decision: OwnerDecision) => void
  held?: () => readonly number[]
  openReleases?: () => readonly string[]
  out: (line: string) => void
  err: (line: string) => void
}

export interface AddArgs extends DecisionTails {
  file: string | null
  supersedes: number[]
  cards: number[]
  text: string
}

export interface AddPlan {
  number: number
  line: string
  file: string
}

export function parseArgs(args: readonly string[]): AddArgs | null {
  const parsed: AddArgs = { file: null, supersedes: [], cards: [], release: null, standing: false, until: null, text: '' }
  const texts: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!
    const value = args[index + 1]
    if (arg === FILE_FLAG && value !== undefined && parsed.file === null) {
      parsed.file = value
      index += 1
    }
    else if (arg === SUPERSEDES_FLAG && value !== undefined && DECISION_REFERENCE.test(value)) {
      parsed.supersedes.push(Number(DECISION_REFERENCE.exec(value)![1]))
      index += 1
    }
    else if (arg === CARD_FLAG && value !== undefined && CARD_REFERENCE.test(value)) {
      parsed.cards.push(Number(CARD_REFERENCE.exec(value)![1]))
      index += 1
    }
    else if (arg === RELEASE_FLAG && value !== undefined && parsed.release === null && RELEASE_VALUE.test(value)) {
      parsed.release = value
      index += 1
    }
    else if (arg === UNTIL_FLAG && value !== undefined && parsed.until === null && UNTIL_VALUE.test(value) && calendarTerm(value)) {
      parsed.until = value
      index += 1
    }
    else if (arg === STANDING_FLAG) {
      parsed.standing = true
    }
    else if (arg.startsWith('--')) {
      return null
    }
    else {
      texts.push(arg)
    }
  }
  if (texts.length !== 1)
    return null
  parsed.text = texts[0]!.trim()
  return parsed
}

export function sourceRefusal(text: string): string | null {
  if (text.startsWith(`${OWNER_SOURCE} `) && text.slice(OWNER_SOURCE.length).trim() !== '')
    return null
  const tag = SOURCE_TAG.exec(text)?.[0]
  const source = tag === undefined ? 'no source' : tag === OWNER_SOURCE ? 'an empty record' : `the source ${tag}`
  return `${PREFIX}${source}: decisions:add writes only the owner's own words, a record that starts with ${OWNER_SOURCE}; nothing written`
}

export function endlessRefusal(args: readonly string[], parsed: AddArgs): string | null {
  if (!hasNoEnd(parsed.text, parsed))
    return null
  const given = args.map(arg => PLAIN_ARGUMENT.test(arg) ? arg : quotedWords(arg))
  return `${PREFIX}${noEndRefusal(pnpmCommand('decisions:add', STANDING_FLAG, ...given))}`
}

export function planAdd(read: string, { text: record, supersedes, ...tails }: AddArgs, now: Date, held: readonly number[] = []): AddPlan | string {
  const { decisions } = parseDecisions(read)
  const missing = supersedes.find(target => !decisions.some(decision => decision.number === target))
  if (missing !== undefined)
    return `${PREFIX}--supersedes D-${missing}: not a decision in the file; nothing written`
  const number = Math.max(0, ...decisions.map(decision => decision.number), ...held) + 1
  const line = writtenLine(number, now, record, tails)
  const superseded = new Set([...supersedes, ...parseDecisions(line).decisions.flatMap(decision => decision.supersedes)])
  const replaced = new Set(decisions.filter(decision => superseded.has(decision.number)).map(decision => decision.line))
  const kept = read.split('\n').filter((_, index) => !replaced.has(index + 1))
  return { number, line, file: `${kept.join('\n').trimEnd()}\n${line}\n` }
}

function recordFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function closedReleaseRefusal(line: string, open: readonly string[]): string | null {
  const release = parseDecisions(line).decisions[0]?.release ?? null
  return release === null || open.includes(release) ? null : `${PREFIX}--release ${release}: not an open plan; ${open.length === 0 ? 'no plan is open' : `open: ${open.join(', ')}`}; nothing written`
}

export function runDecisionsAdd(args: string[], deps: DecisionsAddDeps): number {
  const parsed = parseArgs(args)
  if (parsed === null) {
    deps.err(`${PREFIX}${USAGE}`)
    return 2
  }
  const refusal = sourceRefusal(parsed.text) ?? endlessRefusal(args, parsed)
  if (refusal !== null) {
    deps.err(refusal)
    return 1
  }
  const file = parsed.file ?? deps.decisions
  if (!deps.exists(file)) {
    deps.err(`${PREFIX}no decisions at ${file}`)
    return 1
  }
  const release = deps.lock(file)
  if (typeof release === 'string') {
    deps.err(`${PREFIX}${release}`)
    return 1
  }
  try {
    return addUnderLock(file, parsed, deps)
  }
  finally {
    release()
  }
}

function addUnderLock(file: string, parsed: AddArgs, deps: DecisionsAddDeps): number {
  const original = deps.read(file)
  const now = deps.now()
  const plan = planAdd(original, parsed, now, deps.held?.() ?? [])
  if (typeof plan === 'string') {
    deps.err(plan)
    return 1
  }
  const notOpen = closedReleaseRefusal(plan.line, deps.openReleases?.() ?? [])
  if (notOpen !== null) {
    deps.err(notOpen)
    return 1
  }
  const restore = (): void => {
    if (deps.exists(file) && deps.read(file) === plan.file)
      deps.write(file, original)
  }
  try {
    deps.write(file, plan.file)
  }
  catch (error) {
    restore()
    deps.err(`${PREFIX}D-${plan.number} not written: ${recordFailure(error)}; ${file} restored as it was`)
    return 1
  }
  const refusals = decisionsRefusals(deps.read(file))
  if (refusals.length > 0) {
    restore()
    for (const line of refusals)
      deps.err(line)
    deps.err(`${PREFIX}D-${plan.number} refused: ${refusals.length} refusals, ${file} restored as it was`)
    return 1
  }
  const written = parseDecisions(plan.line).decisions[0]!
  const supersedes = [...new Set([...parsed.supersedes, ...written.supersedes])]
  try {
    deps.record({ ts: now.toISOString(), decisionId: plan.number, text: boundText(written).slice(OWNER_SOURCE.length).trim(), cards: written.cards, ...(supersedes.length === 0 ? {} : { supersedes }), ...(written.release === null ? {} : { release: written.release }), ...(written.standing ? { standing: true } : {}) })
  }
  catch (error) {
    restore()
    deps.err(`${PREFIX}D-${plan.number} not recorded in the bus: ${recordFailure(error)}; ${file} restored as it was`)
    return 1
  }
  deps.out(plan.line)
  return 0
}
