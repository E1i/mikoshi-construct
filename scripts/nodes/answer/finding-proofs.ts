import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export interface FindingProof {
  finding: string
  proof: string
}

export function proofsPath(dir: string, session: string, leaseGen: number): string {
  return path.join(dir, `${session}.${leaseGen}.proofs.json`)
}

export function proofsRule(findings: readonly string[], file: string): string[] {
  if (findings.length === 0)
    return []
  return [`Prove every finding before the session ends: write ${file} as one JSON object whose keys are the finding numbers below and whose values each name the proof of that finding, such as the test that fails without the fix. The bus refuses an answer that leaves a finding without a proof.`, ...findings.map((finding, at) => `${at + 1}. ${finding}`)]
}

export function proofsIn(file: string, findings: readonly string[]): FindingProof[] {
  try {
    const written = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as unknown : null
    const byNumber = typeof written === 'object' && written !== null && !Array.isArray(written) ? written as Record<string, unknown> : {}
    return findings.flatMap((finding, at) => typeof byNumber[String(at + 1)] === 'string' ? [{ finding, proof: byNumber[String(at + 1)] as string }] : [])
  }
  catch {
    return []
  }
}

export function unprovedFindings(given: readonly string[], proofs: readonly FindingProof[] | undefined): string[] {
  const proved = new Set((proofs ?? []).filter(each => each.proof.trim() !== '').map(each => each.finding.trim()))
  return [...new Set(given.map(finding => finding.trim()))].filter(finding => finding !== '' && !proved.has(finding))
}

export function missingProofsPrompt(unproved: readonly string[], file: string): string {
  return [`The bus pushes nothing until every finding has its proof in ${file}. These findings have none yet:`, ...unproved.map(finding => `- ${finding}`), 'Prove each one, or fix what keeps it from being proved, and write its proof under its number; then end the session.'].join('\n')
}
