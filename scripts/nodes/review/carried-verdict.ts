export type VerdictWord = 'pass' | 'changes'

export type CardDiffSource = (head: string) => string

export interface RecordedVerdict {
  head: string
  verdict: string
  findings: string[]
  cardBody: string | null
  rulesVersion: number | null
}

export interface Carried {
  head: string
  verdict: VerdictWord
  findings: string[]
}

export interface Rereview {
  head: string | null
  cardBody: string | null
  rulesVersion: number
  readings: readonly (readonly string[])[]
}

export type UnreadableDiff = (error: unknown) => void

export const RULES_VERSION_KEY = 'rules_version'

const VERDICT_WORDS: ReadonlySet<string> = new Set<VerdictWord>(['pass', 'changes'])

function isVerdictWord(word: string): word is VerdictWord {
  return VERDICT_WORDS.has(word)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

export function recordedVerdictOf(data: Readonly<Record<string, unknown>> | null | undefined): RecordedVerdict | null {
  const payload = data ?? {}
  if (typeof payload.head !== 'string' || typeof payload.verdict !== 'string')
    return null
  return { head: payload.head, verdict: payload.verdict, findings: strings(payload.findings), cardBody: typeof payload.card_body === 'string' ? payload.card_body : null, rulesVersion: typeof payload[RULES_VERSION_KEY] === 'number' ? payload[RULES_VERSION_KEY] : null }
}

export function carriedVerdictLine(earlier: Pick<RecordedVerdict, 'head' | 'verdict'>): string {
  return `the findings equal those of the ${earlier.verdict} verdict at ${earlier.head} on an unchanged card diff, so that verdict is recorded again`
}

function sameFindings(now: readonly string[], then: readonly string[]): boolean {
  const listed = new Set(then)
  const found = new Set(now)
  return found.size === listed.size && [...found].every(finding => listed.has(finding))
}

function sameCardDiff(source: CardDiffSource, head: string, earlier: RecordedVerdict, unreadable: UnreadableDiff): boolean {
  try {
    return earlier.head === head || source(earlier.head) === source(head)
  }
  catch (error) {
    unreadable(error)
    return false
  }
}

export function carriedVerdict(earlier: RecordedVerdict | null, now: Rereview, cardDiff: CardDiffSource, unreadable: UnreadableDiff = () => {}): Carried | null {
  if (earlier === null || now.head === null || !isVerdictWord(earlier.verdict) || earlier.cardBody !== now.cardBody || earlier.rulesVersion !== now.rulesVersion)
    return null
  if (!now.readings.some(findings => sameFindings(findings, earlier.findings)))
    return null
  return sameCardDiff(cardDiff, now.head, earlier, unreadable) ? { head: earlier.head, verdict: earlier.verdict, findings: earlier.findings } : null
}
