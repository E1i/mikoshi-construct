import type { Question } from '../../core/ports/question.js'

function asksForPaths({ kind, paths = [] }: Partial<Question>): boolean {
  return paths.length > 0 && kind !== 'ratchet-growth'
}

export function questionRecord(text: string, change: Partial<Question> = {}): Question {
  return {
    contract: 1,
    id: 'written by the session',
    kind: 'agent-question',
    card: null,
    text,
    paths: [],
    options: [{ label: 'yes', effect: 'the card goes on', ...(asksForPaths(change) ? { action: 'widen' as const } : {}) }, { label: 'no', effect: 'the card is cut' }],
    recommended: 1,
    why: 'The card cannot go on without it.',
    ...change,
  }
}

export function asking(text: string, change: Partial<Question> = {}): { record: Question } {
  return { record: questionRecord(text, change) }
}

export function growthOf(rows: string[]): Partial<Question> {
  return rows.length === 0 ? {} : { kind: 'ratchet-growth', rows }
}

export function widening(text: string, ...paths: string[]): { record: Question } {
  return asking(text, { kind: 'outside-touches', paths })
}

export function writtenQuestion(text: string, change: Partial<Question> = {}): string {
  return JSON.stringify(questionRecord(text, change))
}

export function questionBlock(text: string, change: Partial<Question> = {}): string {
  return blockOf(JSON.stringify(questionRecord(text, change), null, 2))
}

export function blockOf(body: string): string {
  return `\`\`\`question\n${body}\n\`\`\``
}
