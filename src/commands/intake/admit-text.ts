import type { Card, Decision } from '../../card/grammar.js'
import type { CheckedCard } from './check.js'
import path from 'node:path'
import { cardLine, UNCLEAR_PREFIX, WITNESSES_HEADING } from '../../card/grammar.js'
import { isWitnessFieldLine, runsFieldLine } from '../../card/witness-fields.js'
import { CARD_REFERENCE, correctionText } from './check.js'
import { TOUCHES_HEADER } from './confirm.js'
import { defaultParking } from './index.js'
import { bodyCorrections, noteBlock, withoutSettledNotes } from './settle-touches.js'
import { CORRECTED_PREFIX } from './slice.js'

const BLOCKS_SEPARATOR = ' · blocks '
const LEADING_BLOCKS = /^(?:—|#\d+(?:,? #\d+)*)/
const RUNS_HEADER = 'runs: ['

export function ids(references: readonly string[]): number[] {
  return references.map(reference => Number(CARD_REFERENCE.exec(reference)![1]))
}

export function withRunsLine(text: string, runs: readonly string[]): string {
  const lines = text.split('\n')
  const at = lines.findIndex(line => line.startsWith(RUNS_HEADER))
  if (runs.length === 0)
    return at === -1 ? text : lines.filter((_, index) => index !== at).join('\n')
  if (at !== -1)
    return lines.map((line, index) => (index === at ? runsFieldLine(runs) : line)).join('\n')
  const before = lines.findIndex(line => isWitnessFieldLine(line) || line.trim() === WITNESSES_HEADING)
  return before === -1 ? text : [...lines.slice(0, before), runsFieldLine(runs), ...lines.slice(before)].join('\n')
}

export function blocksTail(line: string): string {
  const blocks = line.split(BLOCKS_SEPARATOR)[1] ?? ''
  return blocks.replace(LEADING_BLOCKS, '')
}

export function admittedLine(card: Card, checked: CheckedCard): string {
  const depends = ids(checked.depends)
  const blocks = ids(checked.blocks)
  const decision = checked.decision as Decision
  if (depends.length === card.depends.length && blocks.length === card.blocks.length && decision === card.decision)
    return card.line
  return `${cardLine({ ...card, decision, depends, blocks })}${blocksTail(card.line)}`
}

export function admittedText(text: string, cardHeader: string, line: string, checked: CheckedCard): string {
  const lines = withoutSettledNotes(text).replace(/\n+$/, '').split('\n')
  const headerEnd = lines.findIndex(entry => entry.trim() === '')
  const rewritten = lines.map((entry, index) => {
    if (index >= headerEnd)
      return entry
    if (entry.startsWith(cardHeader))
      return `${cardHeader}${line}`
    if (entry.startsWith(TOUCHES_HEADER))
      return `${TOUCHES_HEADER}${checked.touches.join(', ')}`
    return entry
  })
  const notes = [
    ...checked.unclear.map(entry => `${UNCLEAR_PREFIX}${entry.field} — ${entry.reason}`),
    ...bodyCorrections(checked.corrections).map(correction => `${CORRECTED_PREFIX}${correctionText(correction)}`),
  ].filter(note => !lines.includes(note))
  return [...rewritten, ...noteBlock(rewritten, notes), ''].join('\n')
}

export function admittedCardFile(cardId: number, parkingRoot?: string): string {
  return path.join(parkingRoot ?? defaultParking(), `${cardId}.md`)
}
