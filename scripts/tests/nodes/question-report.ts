import type { Question } from '../../core/question.js'

export function questionRecord(text: string, change: Partial<Question> = {}): Question {
  return {
    contract: 1,
    id: 'written by the session',
    kind: 'agent-question',
    card: null,
    text,
    paths: [],
    options: [{ label: 'yes', effect: 'the card goes on' }, { label: 'no', effect: 'the card is cut' }],
    recommended: 1,
    why: 'The card cannot go on without it.',
    ...change,
  }
}

export function questionBlock(text: string, change: Partial<Question> = {}): string {
  return blockOf(JSON.stringify(questionRecord(text, change), null, 2))
}

export function blockOf(body: string): string {
  return `\`\`\`question\n${body}\n\`\`\``
}
