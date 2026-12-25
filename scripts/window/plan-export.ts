import type { CardBodyReads } from '../core/card-body-reads.js'
import type { CardReads } from '../core/card-reads.js'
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

function cardItem(bodies: CardBodyReads, reads: CardReads, card: number): string {
  const name = cardContract(bodies, reads, card)?.name
  return `- #${card}${name === undefined ? '' : ` ${name}`}`
}

function sectionLines(bodies: CardBodyReads, reads: CardReads, section: ExportSection): string[] {
  return section.cards.length === 0 ? [] : ['', `## ${section.heading} (${section.cards.length})`, '', ...section.cards.map(card => cardItem(bodies, reads, card))]
}

export function planMarkdown(bodies: CardBodyReads, reads: CardReads, release: ExportedRelease): string {
  return [`# ${release.title}`, '', release.goal, '', release.line, ...release.sections.flatMap(section => sectionLines(bodies, reads, section)), ''].join('\n')
}
