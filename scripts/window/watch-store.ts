import { renameSync } from 'node:fs'
import { ARRAYS_TOO, objectOrEmpty } from '../core/events/stored-event.js'
import { messageOf } from '../core/layout/errors.js'
import { unlinkedText, writeAnew } from './unlinked-files.js'
import { WatchRefusal } from './watch-refusal.js'

export interface WokenSignal { kind: string, subject: string, facts: string }

export interface WokenStall { cardId: number, lastEventId: number }

function ownText(file: string): string | null {
  try {
    return unlinkedText(file)
  }
  catch (error) {
    throw new WatchRefusal(`miko:watch: ${messageOf(error)}`)
  }
}

export function legacyCursor(file: string): string | undefined {
  return ownText(file) ?? undefined
}

export function signalIdentity(signal: Pick<WokenSignal, 'kind' | 'subject'>): string {
  return `${signal.kind} · ${signal.subject}`
}

export function withWokenSignals(woken: ReadonlyMap<string, string>, signals: readonly WokenSignal[]): Map<string, string> {
  return new Map([...woken, ...signals.map(signal => [signalIdentity(signal), signal.facts] as const)])
}

export function parseWokenStalls(text: string): Map<number, number> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return undefined
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (!entries.every(([card, id]) => /^[1-9]\d*$/.test(card) && Number.isSafeInteger(id) && (id as number) > 0))
      return undefined
    return new Map(entries.map(([card, id]) => [Number(card), id as number]))
  }
  catch {
    return undefined
  }
}

export function readWokenStalls(file: string): Map<number, number> {
  const text = ownText(file)
  if (text === null)
    return new Map()
  const woken = parseWokenStalls(text)
  if (woken === undefined)
    throw new WatchRefusal(`miko:watch: ${file} is not {"<card>": <last event id it woke on>}: ${JSON.stringify(text.slice(0, 200))}`)
  return woken
}

export function withWoken(woken: ReadonlyMap<number, number>, stalls: readonly WokenStall[]): Map<number, number> {
  const next = new Map(woken)
  for (const stall of stalls)
    next.set(stall.cardId, Math.max(next.get(stall.cardId) ?? 0, stall.lastEventId))
  return next
}

function writeWhole(file: string, value: unknown): void {
  const draft = `${file}.draft`
  writeAnew(draft, `${JSON.stringify(value)}\n`)
  renameSync(draft, file)
}

export function rememberStalls(file: string, stalls: readonly WokenStall[]): void {
  writeWhole(file, Object.fromEntries([...withWoken(readWokenStalls(file), stalls)].sort((a, b) => a[0] - b[0])))
}

export function readWokenSignals(file: string): Map<string, string> {
  const text = ownText(file)
  const woken = text === null ? [] : Object.entries(objectOrEmpty(text, ARRAYS_TOO))
  return new Map(woken.filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

export function rememberSignals(file: string, signals: readonly WokenSignal[]): void {
  writeWhole(file, Object.fromEntries(withWokenSignals(readWokenSignals(file), signals)))
}
