import type { Signal } from '../../src/ui/signal.js'
import { isEntrySignal } from './events/entry-line.js'

export function startedEntryOf(starts: readonly { task?: unknown, entry?: unknown }[], id: string): Signal | undefined {
  return starts.flatMap(({ task, entry }) => task === id && typeof entry === 'object' && entry !== null && isEntrySignal(entry as Record<string, unknown>) ? [entry as Signal] : []).at(-1)
}
