const DECISION = /\bD-[1-9]\d*\b/g

export interface ChainOfCardReads {
  admittedText: (card: number) => { admission: number, text: string } | null
  versionsFrom: (admission: number) => number[]
  mergesOf: (card: number, prs: readonly number[]) => number[]
  lastVerdict: (card: number) => CardChain['verdict']
  lastVerification: (card: number) => number | null
}

export interface CardChain {
  card: number
  versions: number[]
  decisions: string[]
  verdict: { event: number, verdict: unknown } | null
  proof: number | null
}

export function cardChain(reads: ChainOfCardReads, card: number, prs: readonly number[]): CardChain | null {
  const admitted = reads.admittedText(card)
  if (admitted === null)
    return null
  const merges = reads.mergesOf(card, prs)
  return {
    card,
    versions: reads.versionsFrom(admitted.admission),
    decisions: [...new Set(admitted.text.match(DECISION) ?? [])],
    verdict: reads.lastVerdict(card),
    proof: merges.length === 0 ? reads.lastVerification(card) : Math.max(...merges),
  }
}
