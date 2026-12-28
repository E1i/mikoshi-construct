import type { PlanCardReads } from '../core/plan/plan-readings.js'
import { cardContract } from '../intake/card-contract.js'

export interface ExportSection {
  heading: string
  cards: readonly number[]
}

export interface ExportedRelease {
  title: string
  goal: string
  line: string
  sections: readonly ExportSection[]
}

function cardItem(reads: PlanCardReads, card: number): string {
  const name = cardContract(reads.bodies, reads.cards, card)?.name
  return `- #${card}${name === undefined ? '' : ` ${name}`}`
}

function sectionLines(reads: PlanCardReads, section: ExportSection): string[] {
  return section.cards.length === 0 ? [] : ['', `## ${section.heading} (${section.cards.length})`, '', ...section.cards.map(card => cardItem(reads, card))]
}

export function planMarkdown(reads: PlanCardReads, release: ExportedRelease): string {
  return [`# ${release.title}`, '', release.goal, '', release.line, ...release.sections.flatMap(section => sectionLines(reads, section)), ''].join('\n')
}
