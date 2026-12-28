import type { CardBodiesFile, CardText } from '../core/card/card-body-reads.js'

export type CardBodyReader = (cardId: number) => string | null

export type CardBody = CardText

export function cardBodyReaderOf(file: CardBodiesFile): CardBodyReader {
  return cardId => file<string | null>(null, bodies => bodies.textOf(cardId))
}

export function cardBodiesOf(file: CardBodiesFile): CardBody[] {
  return file<CardBody[]>([], bodies => bodies.texts())
}

export function parkedDependsOf(file: CardBodiesFile): Map<number, number[]> {
  return file(new Map<number, number[]>(), bodies => bodies.parkedDepends())
}
