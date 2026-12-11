import { describe, expect, it } from 'vitest'
import { carriesACommand, CLIENT_DENIED_WRITES, CLIENT_DIR, INSTALL_COMMAND, needsInstall, OWNER_PATCH_PLAN, recordedClosureIn, sessionSandbox } from '../../../nodes/launch/sandbox-contract.js'

const CARD = 2877

describe('the session sandbox is the card contract', () => {
  it('grants write on every path of the contract — touches, created paths and the recorded closure — and adds no command beyond the gate', () => {
    const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', 'scripts/nodes/launch/launch-root.ts'], creates: ['scripts/nodes/launch/sandbox-contract.ts'], closure: { closure: ['contract/module-files.json'], ownerPlan: [] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { writes: ['scripts/nodes/launch/**', 'scripts/nodes/launch/launch-root.ts', 'scripts/nodes/launch/sandbox-contract.ts', 'contract/module-files.json'], ownerPatch: [], commands: [], install: false } })
  })

  it('lets the install run when package.json or the lockfile is in the touches', () => {
    expect(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'templates/base/package.json'].every(needsInstall)).toBe(true)
    expect(['package.json.eta', 'scripts/**', 'docs/package.json.md'].some(needsInstall)).toBe(false)
    expect(sessionSandbox(CARD, { touches: ['package.json', 'scripts/**'], creates: [], closure: null })).toEqual({ kind: 'met', sandbox: { writes: ['package.json', 'scripts/**'], ownerPatch: [], commands: [INSTALL_COMMAND], install: true } })
  })

  it('sends a hooks path, named or planned at admission, to the owner patch flow and out of the session\'s writes', () => {
    const named = `${CLIENT_DIR}/hooks/eddies.mjs`
    const planned = `${CLIENT_DIR}/hooks/guard.mjs`
    const verdict = sessionSandbox(CARD, { touches: [named, 'scripts/construct/eddies.mjs'], creates: [], closure: { closure: [], ownerPlan: [{ path: planned, plan: OWNER_PATCH_PLAN }, { path: 'contract/ratchet.json', plan: 'owner-merge' }] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { writes: ['scripts/construct/eddies.mjs'], ownerPatch: [named, planned], commands: [], install: false } })
  })

  it('refuses, with its reason and paths, a contract that writes where the client denies every session', () => {
    expect(CLIENT_DENIED_WRITES).toHaveLength(5)
    for (const denied of [...CLIENT_DENIED_WRITES.map(each => each.endsWith('.json') ? each : `${each}/**`), `${CLIENT_DIR}/skills/x/SKILL.md`]) {
      const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', denied], creates: [], closure: null })
      expect(verdict, denied).toMatchObject({ kind: 'refused', paths: [denied] })
      expect(verdict.kind === 'refused' ? verdict.reason : '').toContain(`card #${CARD} is not launched: its contract writes ${denied}`)
    }
    expect(sessionSandbox(CARD, { touches: [`${CLIENT_DIR}/**`], creates: [], closure: null }).kind).toBe('met')
  })

  it('reads the closure recorded on the admission and nothing malformed', () => {
    expect(recordedClosureIn({ closure: ['a.ts'], ownerPlan: [{ path: 'b.ts', plan: OWNER_PATCH_PLAN }], other: 1 })).toEqual({ closure: ['a.ts'], ownerPlan: [{ path: 'b.ts', plan: OWNER_PATCH_PLAN }] })
    for (const malformed of [null, undefined, {}, { closure: ['a.ts'] }, { closure: [1], ownerPlan: [] }, { closure: [], ownerPlan: [{ path: 'b.ts' }] }])
      expect(recordedClosureIn(malformed as Record<string, unknown> | null)).toBeNull()
  })

  it('names the files whose change can carry a command and the data files that cannot', () => {
    expect(['scripts/ci/run.ts', 'package.json', '.github/workflows/ci.yml', CLIENT_DENIED_WRITES[0]!, 'templates/x.sh'].every(carriesACommand)).toBe(true)
    expect(['scripts/ci/test-weights.json', 'contract/factory.json', 'docs/cli.md'].some(carriesACommand)).toBe(false)
  })
})
