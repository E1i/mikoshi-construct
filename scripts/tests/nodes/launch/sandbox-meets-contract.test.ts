import type { StarterPorts } from '../../../nodes/launch/launch-starter.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { ShiftCardStarter } from '../../../nodes/launch/launch-starter.js'
import { renderPrompt } from '../../../nodes/launch/prompt.js'
import { carriesACommand, CLIENT_DENIED_WRITES, CLIENT_DIR, INSTALL_COMMAND, needsInstall, SANDBOX_UNMET, sessionSandbox } from '../../../nodes/launch/sandbox-contract.js'
import { claudeClient } from '../../client/claude-client.js'

const CARD = 2877
const GATE = 'pnpm run gate'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Launched {
  started: string
  reason: string | null
  detail: string | null
  cut: number
  spawned: number
  settings: string
  body: string
}

function launch(touches: string[], ownerPlan: { path: string, plan: 'owner-patch' | 'owner-merge' }[] = []): Launched {
  const root = mkdtempSync(path.join(tmpdir(), 'sandbox-contract-'))
  roots.push(root)
  const tree = path.join(root, `mc-${CARD}`)
  mkdirSync(tree)
  writeFileSync(path.join(tree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [GATE] } })}\n`)
  const text = parkingFileText({ card: `#${CARD} sandbox-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches, continue: 'stop', who: 'shift', body: 'Do the card.' })
  const seen = { cut: 0, spawned: 0, settings: '', body: '' }
  const ports: StarterPorts = {
    client: claudeClient,
    read: () => text,
    cut: () => {
      seen.cut += 1
      return tree
    },
    base: () => 'b'.repeat(40),
    spawnDetached: (run) => {
      seen.spawned += 1
      seen.settings = run.args.join(' ')
      return 4242
    },
    pgidOf: () => 4242,
    kill: () => {},
    uuid: () => `session-${CARD}`,
    envOf: () => ({}),
    prompt: (task, at) => {
      seen.body = task.body
      return renderPrompt('card {{card}} in {{worktree}}, report {{report}}\n\n', task, at)
    },
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
    closureOf: () => ({ closure: [], ownerPlan }),
  }
  const start = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: 'true' }, ports).start({ cardId: CARD, lane: null })
  const denial = start.kind === 'refused' ? start.denial : null
  return { started: start.kind, reason: denial?.reason ?? null, detail: denial?.detail ?? null, ...seen }
}

describe('the session sandbox is the card contract', () => {
  it('grants write on every path of the contract — touches, created paths and the recorded closure — and the gate commands', () => {
    const verdict = sessionSandbox(CARD, { touches: ['scripts/nodes/launch/**', 'scripts/nodes/launch/launch-root.ts'], creates: ['scripts/nodes/launch/sandbox-contract.ts'], closure: { closure: ['contract/module-files.json'], ownerPlan: [] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { writes: ['scripts/nodes/launch/**', 'scripts/nodes/launch/launch-root.ts', 'scripts/nodes/launch/sandbox-contract.ts', 'contract/module-files.json'], ownerPatch: [], commands: [], install: false } })
    const launched = launch(['scripts/nodes/launch/**'])
    expect(launched.started).toBe('started')
    expect(launched.settings).toContain(`Bash(${GATE})`)
    expect(launched.settings).not.toContain(INSTALL_COMMAND)
  })

  it('lets the install run when package.json or the lockfile is in the touches', () => {
    expect(['package.json', 'pnpm-lock.yaml', 'templates/base/package.json'].every(needsInstall)).toBe(true)
    expect(['package.json.eta', 'scripts/**', 'docs/package.json.md'].some(needsInstall)).toBe(false)
    const launched = launch(['package.json', 'scripts/nodes/launch/**'])
    expect(launched.started).toBe('started')
    expect(launched.settings).toContain(`Bash(${INSTALL_COMMAND})`)
    expect(launched.settings).toContain(`Bash(${GATE})`)
  })

  it('sends a .claude/hooks path, named or planned at admission, to the owner patch flow and out of the session\'s writes', () => {
    const verdict = sessionSandbox(CARD, { touches: ['.claude/hooks/eddies.mjs', 'scripts/construct/eddies.mjs'], creates: [], closure: { closure: [], ownerPlan: [{ path: '.claude/hooks/guard.mjs', plan: 'owner-patch' }, { path: 'contract/ratchet.json', plan: 'owner-merge' }] } })
    expect(verdict).toEqual({ kind: 'met', sandbox: { writes: ['scripts/construct/eddies.mjs'], ownerPatch: ['.claude/hooks/eddies.mjs', '.claude/hooks/guard.mjs'], commands: [], install: false } })
    const launched = launch(['scripts/construct/eddies.mjs'], [{ path: '.claude/hooks/eddies.mjs', plan: 'owner-patch' }])
    expect(launched.started).toBe('started')
    expect(launched.body).toContain('The owner patch flow carries .claude/hooks/eddies.mjs')
  })

  it('refuses at launch, with its reason and before any tree or session, a contract the sandbox cannot meet', () => {
    const named = CLIENT_DENIED_WRITES.map(denied => denied.endsWith('.json') ? denied : `${denied}/**`)
    expect(named).toHaveLength(5)
    for (const unmet of [...named, `${CLIENT_DIR}/skills/x/SKILL.md`]) {
      const launched = launch(['scripts/nodes/launch/**', unmet])
      expect(launched, unmet).toMatchObject({ started: 'refused', reason: SANDBOX_UNMET, cut: 0, spawned: 0 })
      expect(launched.detail).toContain(`its contract writes ${unmet}`)
    }
    expect(sessionSandbox(CARD, { touches: ['.claude/**'], creates: [], closure: null }).kind).toBe('met')
  })

  it('names the files whose change can carry a command and the data files that cannot', () => {
    expect(['scripts/ci/run.ts', 'package.json', '.github/workflows/ci.yml', CLIENT_DENIED_WRITES[0]!, 'templates/x.sh'].every(carriesACommand)).toBe(true)
    expect(['scripts/ci/test-weights.json', 'contract/factory.json', 'docs/cli.md'].some(carriesACommand)).toBe(false)
  })
})
