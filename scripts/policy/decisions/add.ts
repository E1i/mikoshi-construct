import { OWNER_SOURCE, PREFIX } from './decisions.js'
import { continueFixesDecisionOf, namesPrAtHead } from './read.js'

export { ARCHIVE_HEADER, lockFileOf, planAdd, runDecisionsAdd, takeFileLock } from './writer.js'

const PR_AT_A_SHA = new RegExp(`^(?:${OWNER_SOURCE.replace(/[[\]]/g, '\\$&')} )?\\S+ PR #([1-9]\\d*) at ([0-9a-f]+)(?![0-9a-f])`, 'i')
const ANY_FULL_HEAD = '0'.repeat(40)

function decidesAtHead(text: string, pr: number, head: string): boolean {
  return namesPrAtHead(text, pr, head) || continueFixesDecisionOf([{ decisionId: 0, text, cards: [] }], pr, head, []) !== null
}

function closestHeadHint(sha: string, pr: number, heads: readonly string[], atHead: (head: string) => string): string {
  const extending = [...new Set(heads.filter(head => head.startsWith(sha.toLowerCase())))]
  if (extending.length === 1)
    return `the full head is ${extending[0]}: write "${atHead(extending[0]!)}"`
  if (extending.length > 1)
    return `${extending.length} observed heads of PR #${pr} start with ${sha}; name the full one`
  return heads.length === 0 ? `the bus observed no head of PR #${pr}` : `the latest observed head of PR #${pr} is ${heads.at(-1)}`
}

export function roundLimitHeadRefusal(text: string, observedHeads: (pr: number) => readonly string[]): string | null {
  const named = PR_AT_A_SHA.exec(text)
  if (named === null)
    return null
  const pr = Number(named[1])
  const sha = named[2]!
  const shaAt = named[0].length - sha.length
  const atHead = (head: string): string => `${text.slice(0, shaAt)}${head}${text.slice(named[0].length)}`
  if (!decidesAtHead(atHead(ANY_FULL_HEAD), pr, ANY_FULL_HEAD))
    return null
  const heads = observedHeads(pr)
  if (heads.includes(sha))
    return null
  return `${PREFIX}${sha} is not a full observed head of PR #${pr}: the bus reads an allow-merge or continue-fixes record only at a full 40-hex head it observed, so this one would never be answered; ${closestHeadHint(sha, pr, heads, atHead)}; nothing requested`
}
