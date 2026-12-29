import type { ClientAdapter } from '../ports/client/contract.js'
import { builtEntry } from '../core/layout/built-entry.js'

interface ClientRoot {
  defaultClientOfTheBus: () => ClientAdapter
}

export async function defaultClient(): Promise<ClientAdapter> {
  const { defaultClientOfTheBus } = await import(builtEntry(new URL('../supervisor/client-root.ts', import.meta.url), import.meta.url).url.href) as ClientRoot
  return defaultClientOfTheBus()
}
