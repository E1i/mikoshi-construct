import type { DatabaseSync } from 'node:sqlite'
import type { BusOnFakeStore } from './bus-fake.js'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export function openingItsDirectory<Fake extends Pick<BusOnFakeStore, 'openBus'>>(fake: Fake): Fake {
  return {
    ...fake,
    openBus: (file: string): DatabaseSync => {
      mkdirSync(path.dirname(file), { recursive: true })
      return fake.openBus(file)
    },
  }
}
