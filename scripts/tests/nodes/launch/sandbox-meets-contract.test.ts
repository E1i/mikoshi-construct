import type { StarterPorts } from '../../../nodes/launch/launch-starter.js'
import type { OwnerPlanned } from '../../../nodes/launch/sandbox-contract.js'
import type { DiskReader } from '../../../ports/disk.js'
import type { IsolationReader } from '../../../ports/isolation.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_STOPPED } from '../../../core/events.js'
import { leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { LaunchExecutor } from '../../../nodes/launch/launch-executor.js'
import { admissionIn, busAdmission } from '../../../nodes/launch/launch-root.js'
import { ShiftCardStarter } from '../../../nodes/launch/launch-starter.js'
import { CLIENT_DENIED_WRITES, CLIENT_DIR, entryReaches, INSTALL_COMMAND, needsInstall, OWNER_PATCH_PLAN, recordedClosureIn, SANDBOX_UNMET, sessionSandbox } from '../../../nodes/launch/sandbox-contract.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { cardTransitions } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { eventsOf, mergeBench } from '../../bus/merge-bench.js'
import { claudeClient } from '../../client/claude-client.js'

const CARD = 2877
const HOOK_PLANNED = `${CLIENT_DIR}/hooks/guard.mjs`
const SKILL_IN_CLOSURE = `${CLIENT_DIR}/skills/x/SKILL.md`
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const roomy: DiskReader = () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES })
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

describe('the session sandbox is the card contract', () => {
  it('adds no command beyond the gate for a contract that writes no install manifest', () => {
    const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', 'scripts/nodes/launch/launch-root.ts'], creates: ['scripts/nodes/launch/sandbox-contract.ts'], closure: { closure: ['contract/module-files.json'], ownerPlan: [] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { ownerPatch: [], commands: [] } })
  })

  it('lets the install run when package.json or the lockfile is in the touches, the created paths or the closure', () => {
    expect(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'templates/base/package.json'].every(needsInstall)).toBe(true)
    expect(['package.json.eta', 'scripts/**', 'docs/package.json.md'].some(needsInstall)).toBe(false)
    expect(sessionSandbox(CARD, { touches: ['package.json', 'scripts/**'], creates: [], closure: null })).toEqual({ kind: 'met', sandbox: { ownerPatch: [], commands: [INSTALL_COMMAND] } })
    expect(sessionSandbox(CARD, { touches: ['scripts/**'], creates: [], closure: { closure: ['pnpm-lock.yaml'], ownerPlan: [] } })).toEqual({ kind: 'met', sandbox: { ownerPatch: [], commands: [INSTALL_COMMAND] } })
  })

  it('sends a hooks path, named or planned at admission, to the owner patch flow', () => {
    const named = `${CLIENT_DIR}/hooks/eddies.mjs`
    const verdict = sessionSandbox(CARD, { touches: [named, 'scripts/construct/eddies.mjs'], creates: [], closure: { closure: [], ownerPlan: [{ path: HOOK_PLANNED, plan: OWNER_PATCH_PLAN }, { path: 'contract/ratchet.json', plan: 'owner-merge' }] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { ownerPatch: [named, HOOK_PLANNED], commands: [] } })
  })

  it('refuses, with its reason and paths, a contract that writes where the client denies every session', () => {
    expect(CLIENT_DENIED_WRITES).toHaveLength(5)
    for (const denied of [...CLIENT_DENIED_WRITES.map(each => each.endsWith('.json') ? each : `${each}/**`), SKILL_IN_CLOSURE]) {
      const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', denied], creates: [], closure: null })
      expect(verdict, denied).toMatchObject({ kind: 'refused', paths: [denied] })
      expect(verdict.kind === 'refused' ? verdict.reason : '').toContain(`card #${CARD} is not launched: its contract writes ${denied}`)
    }
  })

  it('refuses a glob that covers a denied path, so the session never meets the denial mid-session', () => {
    for (const glob of [`${CLIENT_DIR}/**`, '**']) {
      const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', glob], creates: [], closure: null })
      expect(verdict, glob).toMatchObject({ kind: 'refused', paths: [glob] })
    }
    expect(entryReaches('**', `${CLIENT_DIR}/hooks`)).toBe(true)
    expect(entryReaches(`${CLIENT_DIR}/**`, `${CLIENT_DIR}/hooks`)).toBe(true)
    expect(entryReaches('scripts/**', `${CLIENT_DIR}/hooks`)).toBe(false)
    expect(sessionSandbox(CARD, { touches: [`${CLIENT_DIR}/rules/**`, `${CLIENT_DIR}/agents/review.md`], creates: [], closure: null }).kind).toBe('met')
  })

  it('reads the closure recorded on the admission and nothing malformed', () => {
    expect(recordedClosureIn({ closure: ['a.ts'], ownerPlan: [{ path: 'b.ts', plan: OWNER_PATCH_PLAN }], other: 1 })).toEqual({ closure: ['a.ts'], ownerPlan: [{ path: 'b.ts', plan: OWNER_PATCH_PLAN }] })
    for (const malformed of [null, undefined, {}, { closure: ['a.ts'] }, { closure: [1], ownerPlan: [] }, { closure: [], ownerPlan: [{ path: 'b.ts' }] }])
      expect(recordedClosureIn(malformed as Record<string, unknown> | null)).toBeNull()
  })
})

function cardText(cardId: number): string {
  return parkingFileText({ card: `#${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${cardId}`, touches: ['scripts/bus/**'], continue: 'stop', who: 'shift', body: 'Do the card.' })
}

function launchOnTheBus(closure: string[], ownerPlan: OwnerPlanned[]) {
  const cardId = 9101
  const root = mkdtempSync(path.join(tmpdir(), 'sandbox-bus-'))
  roots.push(root)
  const tree = path.join(root, `mc-${cardId}`)
  mkdirSync(tree)
  const bench = mergeBench()
  const seen = { cut: 0, spawned: 0, body: '' }
  const ports: StarterPorts = {
    client: claudeClient,
    read: read => read === cardId ? cardText(cardId) : null,
    cut: () => {
      seen.cut += 1
      return tree
    },
    base: () => 'b'.repeat(40),
    spawnDetached: () => {
      seen.spawned += 1
      return 4343
    },
    pgidOf: () => 4343,
    kill: () => {},
    uuid: () => `sess-${cardId}`,
    envOf: () => ({}),
    prompt: (task) => {
      seen.body = task.body
      return task.body
    },
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
    admissionOf: busAdmission(bench.busPath),
  }
  const starter = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: 'true' }, ports)
  const executor = new LaunchExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: bench.db, starter, clock: bench.clock.now, disk: roomy, isolation: sandboxed })
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'netwatch', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text: cardText(cardId), textSha: textSha(cardText(cardId)), closure, ownerPlan }, legacy: false })
  bench.tick()
  const recorded = admissionIn(bench.db, cardId)
  const lease = leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'launch', 'worker:launch:worker-1')
  const outcome = executor.launch(lease!)
  const stopped = eventsOf(bench.db, CARD_STOPPED)
  bench.close()
  return { outcome, recorded, stopped, ...seen }
}

describe('a launch on the bus reads the closure its admission recorded', () => {
  it('reads closure and ownerPlan off the card.admitted event, and tells the session about a planned hooks path', () => {
    const launched = launchOnTheBus([], [{ path: HOOK_PLANNED, plan: OWNER_PATCH_PLAN }])
    expect(launched.recorded).toMatchObject({ closure: [], ownerPlan: [{ path: HOOK_PLANNED, plan: OWNER_PATCH_PLAN }] })
    expect(launched.outcome).toMatchObject({ kind: 'started' })
    expect(launched.body).toContain(`The owner patch flow carries ${HOOK_PLANNED}`)
  })

  it('withdraws a launch whose recorded closure the sandbox cannot meet, and stops the card with its reason and paths', () => {
    const launched = launchOnTheBus([SKILL_IN_CLOSURE], [])
    expect(launched.outcome).toMatchObject({ kind: 'denied', denial: { reason: SANDBOX_UNMET, paths: [SKILL_IN_CLOSURE] }, next: 'withdrawn' })
    expect(launched).toMatchObject({ cut: 0, spawned: 0 })
    expect(launched.stopped).toEqual([expect.objectContaining({ reason: 'fault', paths: [SKILL_IN_CLOSURE], detail: expect.stringContaining(`${SANDBOX_UNMET}: card #9101 is not launched`) })])
  })
})
