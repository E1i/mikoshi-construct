import type { CardDropPort } from './server.js'
import { existsSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { busPathOfId } from '../../../scripts/core/layout/bus-path.js'

export const DROP_ANSWERED_WITHIN_MS = 15_000
const DROP_ASKED_EVERY_MS = 250

export interface DropAnswer {
  done: boolean
  detail: string
}

export interface CardDropBus {
  ask: (busPath: string, card: number, reason: string) => number
  answerTo: (busPath: string, request: number) => DropAnswer | null
}

export interface DropPatience {
  withinMs: number
  everyMs: number
}

const PATIENCE: DropPatience = { withinMs: DROP_ANSWERED_WITHIN_MS, everyMs: DROP_ASKED_EVERY_MS }

function answerIfRead(bus: CardDropBus, busPath: string, request: number): DropAnswer | null {
  try {
    return bus.answerTo(busPath, request)
  }
  catch {
    return null
  }
}

async function answerWithin(bus: CardDropBus, busPath: string, request: number, { withinMs, everyMs }: DropPatience): Promise<DropAnswer | null> {
  const until = Date.now() + withinMs
  for (;;) {
    const answered = answerIfRead(bus, busPath, request)
    if (answered !== null || Date.now() >= until)
      return answered
    await pause(everyMs)
  }
}

export function cardDropsOn(home: string, bus: CardDropBus, patience: DropPatience = PATIENCE): CardDropPort {
  return {
    drop: async (repo, card, reason) => {
      const busPath = repo === null ? null : busPathOfId(home, repo)
      if (busPath === null || !existsSync(busPath))
        return { status: 'refused', reason: `no bus of ${repo ?? 'this page'} is on this machine; nothing written` }
      const request = bus.ask(busPath, card, reason)
      const answered = await answerWithin(bus, busPath, request, patience)
      if (answered === null)
        return { status: 'asked', request }
      return answered.done ? { status: 'dropped', request } : { status: 'refused', reason: answered.detail }
    },
  }
}
