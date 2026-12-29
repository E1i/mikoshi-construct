import { readFileSync } from 'node:fs'
import path from 'node:path'

export const EDDIES_CONFIG_FILE = '.claude/eddies.json'
const CARD_LINE = 'cardContextLine'
const CARD_LINE_BY_SIZE = 'cardContextLineBySize'

export interface CardLine {
  line: number
  key: string
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function jsonObjectIn(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

export function eddiesConfigIn(root: string): Record<string, unknown> | null {
  return jsonObjectIn(path.join(root, EDDIES_CONFIG_FILE))
}

function sizedLineOf(config: Record<string, unknown>, size: string | undefined): CardLine | null {
  const lines = config[CARD_LINE_BY_SIZE]
  if (size === undefined || lines === null || typeof lines !== 'object' || !Object.hasOwn(lines, size))
    return null
  const line = positiveNumber((lines as Record<string, unknown>)[size])
  return line === null ? null : { line, key: `${CARD_LINE_BY_SIZE}.${size}` }
}

export function cardLineOfConfig(config: Record<string, unknown>, size: string | undefined): CardLine | null {
  const sized = sizedLineOf(config, size)
  if (sized !== null)
    return sized
  const line = positiveNumber(config[CARD_LINE])
  return line === null ? null : { line, key: CARD_LINE }
}

export function cardLineIn(root: string, size: string | undefined): CardLine | null {
  const config = eddiesConfigIn(root)
  return config === null ? null : cardLineOfConfig(config, size)
}
