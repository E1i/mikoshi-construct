import type { AcceptedConcepts } from '../../scripts/contract/factory.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { conceptsSection } from '../../scripts/contract/factory.js'
import { CONCEPTS } from '../../scripts/contract/factory/concepts.js'
import { mergePolicy } from '../../scripts/policy/policy.js'
import { cardBody } from '../../scripts/tests/bus/github-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')
const ACCEPTED = 'contract/accepted.json'
const MODULE_ROOTS = ['src', 'scripts']
const NOT_MODULES = /^scripts\/tests\//
const SOURCE_FILE = /\.(?:ts|mts|mjs|js)$/
const NAMES_THE_ACCEPTED_MODEL = /accepted\.json/
const ANY_WRITE_CALL = /\b(?:writeFile|appendFile|rename|copyFile|cp|createWriteStream|writeJson|writeAtomic)\w*\(/

function writesTheAcceptedModel(source: string): boolean {
  return NAMES_THE_ACCEPTED_MODEL.test(source) && ANY_WRITE_CALL.test(source)
}

function modulesUnder(root: string): string[] {
  return readdirSync(path.join(REPO_ROOT, root), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(file => !NOT_MODULES.test(file))
}

describe('the accepted model', () => {
  const ownerMergesText = readFileSync(path.join(REPO_ROOT, 'architecture/owner-merges.md'), 'utf8')

  it('the record holds its version and the concepts the owner ratified', () => {
    expect(JSON.parse(readFileSync(path.join(REPO_ROOT, ACCEPTED), 'utf8'))).toEqual({
      acceptedVersion: 1,
      concepts: {
        'answer-duties': { owner: 'scripts/nodes/answer/duties/', decision: 'D-1231' },
        'bus-read': { owner: 'scripts/core/bus-read/', decision: 'D-1231' },
        'card': { owner: 'src/card/grammar.ts', decision: 'D-1231' },
        'ci-reading': { owner: 'src/ci-state.ts', decision: 'D-1231' },
        'generated-files': { owner: 'scripts/core/layout/generated-files.ts', decision: 'D-335' },
        'ghost': { owner: 'scripts/ladder/supervise.ts', decision: 'D-1231' },
        'git': { owner: 'scripts/ports/git.ts', decision: 'D-1231' },
        'handoff-status': { owner: 'scripts/core/session/handoff-status.ts', decision: 'D-1231' },
        'lane': { owner: 'scripts/nodes/launch/lane-assign.ts', decision: 'D-1231' },
        'layers': { owner: 'scripts/core/quality/layer-map.ts', decision: 'D-1231' },
        'live-session': { owner: 'scripts/ports/session-liveness.ts', decision: 'D-1231' },
        'owner-commands': { owner: 'scripts/core/command-registry/owner-commands.ts', decision: 'D-1231' },
        'owner-decisions': { owner: 'scripts/policy/decisions/', decision: 'D-1231' },
        'pid-liveness': { owner: 'scripts/quality/pid-alive.ts', decision: 'D-1231' },
        'process-table': { owner: 'scripts/ports/process-table.ts', decision: 'D-1231' },
        'shard': { owner: 'scripts/policy/shards.ts', decision: 'D-1231' },
        'stop': { owner: 'scripts/core/card/card-automaton.ts', decision: 'D-1231' },
        'task': { owner: 'scripts/core/queue.ts', decision: 'D-1231' },
        'wait': { owner: 'scripts/core/card/card-wait-rows.ts', decision: 'D-1231' },
        'window-requests': { owner: 'scripts/window/requests/', decision: 'D-1231' },
      },
    })
  })

  it('every concept of the table has its owner accepted by a decision', () => {
    const { concepts } = JSON.parse(readFileSync(path.join(REPO_ROOT, ACCEPTED), 'utf8')) as { concepts: AcceptedConcepts }
    const statuses = Object.entries(conceptsSection(concepts)).map(([id, concept]) => [id, concept.status])
    expect(statuses).toEqual(CONCEPTS.map(({ id }) => [id, 'accepted']))
  })

  it('the accepted model is an owner-merged path', () => {
    for (const lifted of [{}, { shardActive: true }, { windowShard: 'shard-1' }]) {
      const verdict = mergePolicy({
        cardId: 1042,
        description: cardBody(942),
        headRef: 'feat/card-1042',
        title: 'feat: card #1042',
        files: [ACCEPTED],
        patched: [],
        ownerMergesText,
        shardActive: false,
        shardUnder: null,
        windowShard: null,
        decisions: [],
        ...lifted,
      })
      expect(verdict).toMatchObject({ kind: 'denied', rule: 'no_shard_merge' })
    }
  })

  it('no module writes the accepted model', () => {
    const writers = MODULE_ROOTS.flatMap(modulesUnder)
      .filter(file => writesTheAcceptedModel(readFileSync(path.join(REPO_ROOT, file), 'utf8')))
    expect(writers).toEqual([])
  })

  it('a module that names the accepted model and writes anything is a writer, whatever the variable and however the call is split', () => {
    expect(writesTheAcceptedModel(`writeFileSync('${ACCEPTED}', text)`)).toBe(true)
    expect(writesTheAcceptedModel(`const target = '${ACCEPTED}'\nwriteFileSync(target, text)`)).toBe(true)
    expect(writesTheAcceptedModel(`renameSync(\n  temporary,\n  '${ACCEPTED}',\n)`)).toBe(true)
  })

  it('a module that only reads the accepted model, and a writer that never names it, are not writers', () => {
    expect(writesTheAcceptedModel(`readFileSync('${ACCEPTED}', 'utf8')`)).toBe(false)
    expect(writesTheAcceptedModel(`writeFileSync('contract/factory.json', text)`)).toBe(false)
  })
})
