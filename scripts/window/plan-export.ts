import type { DatabaseSync } from 'node:sqlite'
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

function cardItem(db: DatabaseSync, reads: CardReads, card: number): string {
  const name = cardContract(db, reads, card)?.name
  return `- #${card}${name === undefined ? '' : ` ${name}`}`
}

function sectionLines(db: DatabaseSync, reads: CardReads, section: ExportSection): string[] {
  return section.cards.length === 0 ? [] : ['', `## ${section.heading} (${section.cards.length})`, '', ...section.cards.map(card => cardItem(db, reads, card))]
}

export function planMarkdown(db: DatabaseSync, reads: CardReads, release: ExportedRelease): string {
  return [`# ${release.title}`, '', release.goal, '', release.line, ...release.sections.flatMap(section => sectionLines(db, reads, section)), ''].join('\n')
}
