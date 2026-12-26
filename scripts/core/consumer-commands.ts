export const OWNER_WORDS_PLACEHOLDER = '…'

export const DECISION_PLACEHOLDER = '<decision>'

export const GENERAL_DECISION_TARGET = 'decide'

export const STANDING_FLAG = '--standing'

const LIVE_INSIDE_DOUBLE_QUOTES = /["\\$`]/g

export function quotedWords(words: string): string {
  return `"${words.replace(LIVE_INSIDE_DOUBLE_QUOTES, '\\$&')}"`
}

export type CommandPlace = 'installed' | 'checkout'

export interface ConsumerCommand {
  id: string
  bin: string
  args: readonly string[]
  checkout: readonly [script: string, ...args: string[]] | null
}

export const CONSUMER_COMMANDS = [
  { id: 'miko', bin: 'miko', args: [], checkout: ['miko'] },
  { id: 'miko-request', bin: 'miko', args: ['request'], checkout: ['bus:request'] },
  { id: 'answer', bin: 'construct-answer', args: [], checkout: ['owner:answer'] },
  { id: 'answer-decide', bin: 'construct-answer', args: [GENERAL_DECISION_TARGET], checkout: ['owner:answer', GENERAL_DECISION_TARGET] },
  { id: 'factory', bin: 'construct-factory', args: [], checkout: ['factory:start'] },
  { id: 'intake', bin: 'construct-intake', args: [], checkout: ['intake'] },
  { id: 'intake-admit', bin: 'construct-intake', args: ['--admit'], checkout: ['intake', '--admit'] },
  { id: 'mutations', bin: 'construct-mutations', args: [], checkout: ['mutations'] },
  { id: 'construct', bin: 'construct', args: [], checkout: ['dev'] },
  { id: 'init', bin: 'construct', args: ['init'], checkout: ['dev', 'init'] },
  { id: 'attach', bin: 'construct', args: ['attach'], checkout: ['dev', 'attach'] },
  { id: 'attach-upgrade', bin: 'construct', args: ['attach', '--upgrade'], checkout: ['dev', 'attach', '--upgrade'] },
  { id: 'detach', bin: 'construct', args: ['detach'], checkout: ['dev', 'detach'] },
  { id: 'doctor', bin: 'construct', args: ['doctor'], checkout: ['dev', 'doctor'] },
  { id: 'sync', bin: 'construct', args: ['sync'], checkout: ['dev', 'sync'] },
  { id: 'sync-apply', bin: 'construct', args: ['sync', '--apply'], checkout: ['dev', 'sync', '--apply'] },
  { id: 'board', bin: 'construct', args: ['board'], checkout: ['board'] },
  { id: 'say', bin: 'construct', args: ['say'], checkout: ['owner:say'] },
  { id: 'mutate-judge', bin: 'construct', args: ['mutate', 'judge'], checkout: ['mutate', 'judge'] },
  { id: 'npx-construct', bin: 'mikoshi-construct', args: [], checkout: null },
] as const satisfies readonly ConsumerCommand[]

export type ConsumerCommandId = typeof CONSUMER_COMMANDS[number]['id']

const COMMAND_JOIN = ' && '

const HELP_FLAGS: readonly string[] = ['--help', '-h']

export function asksForHelp(argv: readonly string[]): boolean {
  return argv.some(argument => HELP_FLAGS.includes(argument))
}

export function commandLine(program: string, args: readonly (string | number)[]): string {
  return [program, ...args].join(' ')
}

function rowOf(id: ConsumerCommandId): ConsumerCommand {
  return CONSUMER_COMMANDS.find(row => row.id === id)!
}

export function commandFor(id: ConsumerCommandId, place: 'installed'): string
export function commandFor(id: ConsumerCommandId, place: CommandPlace): string | null
export function commandFor(id: ConsumerCommandId, place: CommandPlace): string | null {
  const { bin, args, checkout } = rowOf(id)
  if (place === 'installed')
    return commandLine(bin, args)
  return checkout === null ? null : commandLine('pnpm', checkout)
}

export const ANSWER_BIN = rowOf('answer').bin

export const MIKO_BIN = rowOf('miko').bin

export const MIKO_START = commandFor('miko', 'installed')

export const OWNER_ANSWER_START = commandFor('answer', 'installed')

export function answerBinCommand(target: string, words: string): string {
  return `${OWNER_ANSWER_START} ${target} "${words}"`
}

export function cardTargetOf(card: number): string {
  return `#${card}`
}

export function consumerDecisionCommand(words: string, cards: readonly number[] = []): string {
  if (cards.length === 0)
    return commandLine(commandFor('answer-decide', 'installed'), [STANDING_FLAG, quotedWords(words)])
  return cards.map(card => answerBinCommand(`${GENERAL_DECISION_TARGET} ${cardTargetOf(card)}`, words)).join(COMMAND_JOIN)
}

export function cardDecisionCommandOf(card: number): string {
  return consumerDecisionCommand(DECISION_PLACEHOLDER, [card])
}

export function commandsOf(line: string): string[] {
  return line.split(COMMAND_JOIN).map(command => command.trim()).filter(command => command.length > 0)
}
