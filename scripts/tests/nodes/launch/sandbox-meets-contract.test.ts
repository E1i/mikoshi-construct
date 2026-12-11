import { describe, expect, it } from 'vitest'
import { CLIENT_DENIED_WRITES, CLIENT_DIR, entryReaches, INSTALL_COMMAND, needsInstall, OWNER_PATCH_PLAN, recordedClosureIn, sessionSandbox } from '../../../nodes/launch/sandbox-contract.js'

const CARD = 2877
const HOOK_PLANNED = `${CLIENT_DIR}/hooks/guard.mjs`
const SKILL_IN_CLOSURE = `${CLIENT_DIR}/skills/x/SKILL.md`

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
