import type { InReleaseScope } from '../../../nodes/launch/release-scope.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_PLANNED, PLAN_CLOSED, PLAN_OPENED } from '../../../core/events.js'
import { BusFake } from '../../bus/bus-fake.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const RELEASE = 'factory-scope'
const BLOCKER_OF_BLOCKER = 3100
const BLOCKER = 3101
const RELEASE_CARD = 3102
const BACKLOG = 3103
const BACKLOG_BLOCKER = 3104
const TS = '2026-12-09T10:00:00.000Z'
const LAUNCH_DIR = 'scripts/nodes/launch/'
const TESTS_DIR = 'scripts/tests/'
const SERVING_NODES = ['answer', 'review', 'merge']
const SCOPE_MODULE = 'release-scope'

function owner(bus: BusFake, type: string, cardId: number | null, payload: Record<string, unknown>): void {
  bus.append({ ts: TS, type, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId ?? ''}:${JSON.stringify(payload)}`, payload, legacy: false })
}

function admit(bus: BusFake, cardId: number, depends: number[] = []): void {
  bus.append({ ts: TS, type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { depends, decision: 'auto', contour: 'cheap' }, legacy: false })
}

function openRelease(bus: BusFake, planned: readonly number[]): void {
  owner(bus, PLAN_OPENED, null, { id: RELEASE, title: RELEASE, goal: 'ship the release' })
  planned.forEach((cardId, request) => owner(bus, CARD_PLANNED, cardId, { card: `#${cardId}`, release: RELEASE, request: request + 1 }))
}

function openPlans(bus: BusFake): Set<string> {
  const closed = new Set(bus.all([PLAN_CLOSED]).map(row => String(row.data?.plan)))
  return new Set(bus.all([PLAN_OPENED]).map(row => String(row.data?.id)).filter(plan => !closed.has(plan)))
}

async function launchScope(bus: BusFake): Promise<InReleaseScope> {
  const { scopeAround } = await import('../../../nodes/launch/release-scope.js')
  const open = openPlans(bus)
  const planned = bus.all([CARD_PLANNED]).filter(row => open.has(String(row.data?.release))).map(row => row.card_id!)
  const dependsOf = (cardId: number): number[] => (bus.latest({ card: cardId, types: [CARD_ADMITTED] })?.data?.depends as number[] | undefined) ?? []
  return scopeAround(planned, dependsOf)
}

function queued(bus: BusFake): number[] {
  return [...bus.perCard({ types: [CARD_ADMITTED] }).keys()]
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
}

function importsTheScope(file: string): boolean {
  return readFileSync(path.join(ROOT, file), 'utf8').includes(`/${SCOPE_MODULE}.js'`)
}

describe('launch reads only the open release and what it depends on', () => {
  it('a card outside the open release is never leased by launch while a release card waits', async () => {
    const bus = new BusFake()
    openRelease(bus, [RELEASE_CARD])
    admit(bus, BLOCKER_OF_BLOCKER)
    admit(bus, BLOCKER, [BLOCKER_OF_BLOCKER])
    admit(bus, RELEASE_CARD, [BLOCKER])
    admit(bus, BACKLOG_BLOCKER)
    admit(bus, BACKLOG, [BACKLOG_BLOCKER])

    const inScope = await launchScope(bus)

    expect(queued(bus).filter(cardId => inScope({ cardId }))).toEqual([BLOCKER_OF_BLOCKER, BLOCKER, RELEASE_CARD])
    expect(inScope({ cardId: BACKLOG })).toBe(false)
    expect(inScope({ cardId: BACKLOG_BLOCKER })).toBe(false)
  })

  it('with no open release launch reads every queued card as before', async () => {
    const bus = new BusFake()
    openRelease(bus, [RELEASE_CARD])
    owner(bus, PLAN_CLOSED, null, { plan: RELEASE })
    admit(bus, RELEASE_CARD)
    admit(bus, BACKLOG)

    const inScope = await launchScope(bus)

    expect(queued(bus).filter(cardId => inScope({ cardId }))).toEqual([RELEASE_CARD, BACKLOG])
  })
})

describe('the launch scope narrows launch only', () => {
  it('a backlog card with a live pull request is still served by answer, review and merge', () => {
    const serving = SERVING_NODES.flatMap(node => sourcesUnder(`scripts/nodes/${node}`))
    expect(serving.length).toBeGreaterThan(0)
    expect(serving.filter(importsTheScope)).toEqual([])
    expect(sourcesUnder('scripts').filter(file => !file.startsWith(TESTS_DIR)).filter(importsTheScope).filter(file => !file.startsWith(LAUNCH_DIR))).toEqual([])
  })
})
