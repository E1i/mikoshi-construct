import type { BusEvent } from '../../../ports/bus-shapes.js'
import type { BusFileWriter } from '../../ghosts/card-started-bus.js'
import { parseCard } from '../../../../src/card/grammar.js'
import { appendToBusFile } from '../../ghosts/card-started-bus.js'

function admissionOf(line: string): BusEvent {
  const parsed = parseCard(line)
  if (parsed.kind !== 'card')
    throw new Error(`not a card: ${line}`)
  const { id, depends, decision, contour } = parsed.card
  return { ts: '2026-10-03T00:00:00.000Z', type: 'card.admitted', actor: 'worker:intake:test', cardId: id, pr: null, head: null, dedupeKey: `card.admitted:${id}:${line}`, payload: { card: line, lane: null, depends, decision, contour }, legacy: false }
}

export function admitCards<Db extends { close: () => void }>(busPath: string, lines: string[], bus: BusFileWriter<Db>): void {
  appendToBusFile(busPath, lines.map(admissionOf), bus)
}
