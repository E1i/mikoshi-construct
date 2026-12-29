import { Buffer } from 'node:buffer'

export const PROMPT_BYTES_PER_TOKEN = 3

export function promptTokens(prompt: string): number {
  return Math.ceil(Buffer.byteLength(prompt) / PROMPT_BYTES_PER_TOKEN)
}

export function startContextOver(prompt: string, line: number | null, overhead = 0): number | null {
  const start = overhead + promptTokens(prompt)
  return line !== null && start >= line ? start : null
}

export function startOverLineDetail(cardId: number, tokens: number, line: string, size: string | null | undefined): string {
  return `card #${cardId}: the start prompt measures about ${tokens} tokens before the spawn, at or past the context warn line ${line} of a ${size ?? 'unsized'} card, so the session is not spawned to die at the warn and be leased again; cut the card or raise its size`
}
