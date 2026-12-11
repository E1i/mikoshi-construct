export const ANSWER_BIN = 'construct-answer'

export const MIKO_BIN = 'miko'

export const OWNER_WORDS_PLACEHOLDER = '…'

export const DECISION_PLACEHOLDER = '<decision>'

export const GENERAL_DECISION_TARGET = 'decide'

const COMMAND_JOIN = ' && '

export function answerBinCommand(target: string, words: string): string {
  return `${ANSWER_BIN} ${target} "${words}"`
}

export function cardTargetOf(card: number): string {
  return `#${card}`
}

export function consumerDecisionCommand(words: string, cards: readonly number[] = []): string {
  if (cards.length === 0)
    return answerBinCommand(GENERAL_DECISION_TARGET, words)
  return cards.map(card => answerBinCommand(cardTargetOf(card), words)).join(COMMAND_JOIN)
}

export function cardDecisionCommandOf(card: number): string {
  return consumerDecisionCommand(DECISION_PLACEHOLDER, [card])
}

export const MIKO_START = MIKO_BIN

export const OWNER_ANSWER_START = ANSWER_BIN

const SAMPLE_CARD = 1

export const CONSUMER_COMMANDS: readonly string[] = Object.freeze([
  MIKO_START,
  OWNER_ANSWER_START,
  answerBinCommand('Q1', OWNER_WORDS_PLACEHOLDER),
  answerBinCommand(cardTargetOf(SAMPLE_CARD), OWNER_WORDS_PLACEHOLDER),
  cardDecisionCommandOf(SAMPLE_CARD),
  consumerDecisionCommand(DECISION_PLACEHOLDER),
])

export function commandsOf(line: string): string[] {
  return line.split(COMMAND_JOIN).map(command => command.trim()).filter(command => command.length > 0)
}
