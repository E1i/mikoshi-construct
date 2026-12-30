import type { ClientAdapter } from '../../ports/client/contract.js'
import type { ClientDescription } from '../../ports/client/described/schema.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describedAdapter } from '../../ports/client/described/adapter.js'
import { parsedDescription } from '../../ports/client/described/schema.js'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')

export type DescribedFixture = 'described-codex' | 'described-opencode'

export function fixtureFile(name: string): string {
  return path.join(FIXTURES, name)
}

export function recordedStream(name: string): string {
  return readFileSync(fixtureFile(`${name}.jsonl`), 'utf8')
}

export function rawDescription(name: DescribedFixture): Record<string, unknown> {
  return JSON.parse(readFileSync(fixtureFile(`${name}.json`), 'utf8')) as Record<string, unknown>
}

export function descriptionOf(raw: unknown): ClientDescription {
  const description = parsedDescription(raw)
  if ('kind' in description)
    throw new Error(description.reason)
  return description
}

export function verifiedClient(name: DescribedFixture): ClientAdapter {
  return describedAdapter(descriptionOf(rawDescription(name)), () => null)
}
