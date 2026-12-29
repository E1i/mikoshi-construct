import type { ShiftTask } from '../../../src/card/task-file.js'
import type { ReviewDepth } from '../../ladder/verdict.js'
import type { ClientAdapter, RoleTextName } from '../../ports/client/contract.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTaskFile } from '../../../src/card/task-file.js'
import { briefBody, reviewBody } from '../../ladder/ladder.js'
import { renderPrompt } from '../../nodes/launch/prompt.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { reviewPrompt } from '../../nodes/review/review-prompt.js'
import { reviewSession } from '../../nodes/review/review-session.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { recordedClient } from '../../ports/client/index.js'
import { claudeClient } from './claude-client.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CLIENT_DIRECTORY = '.claude/'
const PROMPT_SOURCES = ['scripts/nodes/launch/prompt.ts', 'scripts/nodes/review/review-prompt.ts', 'scripts/ladder/ladder.ts']
const TODAY: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': '.claude/skills/probe/SKILL.md',
  'brief-agent': '.claude/agents/brief.md',
  'scan-agent': '.claude/agents/scan.md',
  'review-agent': '.claude/agents/review.md',
}
const NAMES = Object.keys(TODAY) as RoleTextName[]
const REASON = 'this client holds no role text'
const LEASE = { taskKey: 'review:1', queue: 'review' as const, cardId: 9, pr: 1, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:review:w' }

const elsewhere: ClientAdapter = { ...claudeClient, roleText: name => `elsewhere/${name}.txt` }
const refusing: ClientAdapter = { ...claudeClient, roleText: () => ({ kind: 'refused', reason: REASON }) }

function taskOf(kind: 'implement' | 'probe', body: string): ShiftTask {
  const parsed = parseTaskFile('01.md', `card: #9 task-9 [${kind}/runner/S/cheap/${kind === 'probe' ? 'none' : 'auto'}] · depends — · blocks —\nbranch: b\ntouches: a\n\n${body}\n`)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  return parsed.task
}

function launchPromptOf(client: ClientAdapter, body: string, kind: 'implement' | 'probe' = 'probe'): string {
  return renderPrompt('', taskOf(kind, body), { worktree: '/tree', report: '/report.md', gate: { prepush: [], handoffWrite: null, codeMatrix: null }, client })
}

function ladderReviewOf(client: ClientAdapter, depth: ReviewDepth): string {
  return reviewBody(client, taskOf('implement', 'x').card, '/brief.md', { risk: 'R1', depth })
}

const PROMPTS: readonly { prompt: string, names: RoleTextName[], build: (client: ClientAdapter) => string }[] = [
  { prompt: 'the launch of a probe', names: ['probe-skill'], build: client => launchPromptOf(client, 'Look.') },
  { prompt: 'the review', names: ['review-agent'], build: client => reviewPrompt(client, LEASE, fullReview('a fixed plan'), '/tree', '/verdict.json') },
  { prompt: 'the review session', names: ['review-agent'], build: client => reviewSession(client, '/repo', '/reviews', 's-1', LEASE, fullReview('a fixed plan'), {}).prompt },
  { prompt: 'the ladder brief', names: ['brief-agent'], build: client => briefBody(client, taskOf('implement', 'x').card, '/brief.md') },
  { prompt: 'the full ladder review', names: ['scan-agent', 'review-agent'], build: client => ladderReviewOf(client, 'full') },
  { prompt: 'the diff ladder review', names: ['review-agent'], build: client => ladderReviewOf(client, 'diff') },
]

describe('a prompt names the role text where its client finds it', () => {
  it.each(PROMPTS)('$prompt names the place the client gives and no client directory', ({ names, build }) => {
    const text = build(elsewhere)
    expect(NAMES.filter(name => text.includes(`elsewhere/${name}.txt`))).toEqual(NAMES.filter(name => names.includes(name)))
    expect(text).not.toContain(CLIENT_DIRECTORY)
  })

  it.each(PROMPTS)('$prompt keeps the paths of today on both adapters', ({ names, build }) => {
    for (const client of [claudeClient, codexAdapter]) {
      const text = build(client)
      expect(NAMES.filter(name => text.includes(TODAY[name])), client.id).toEqual(NAMES.filter(name => names.includes(name)))
    }
  })

  it.each(PROMPTS)('$prompt is not built when the client refuses the role text, and the reason is kept', ({ build }) => {
    expect(() => build(refusing)).toThrow(REASON)
  })

  it('a prompt that needs no role text is built on a client that refuses one', () => {
    expect(launchPromptOf(refusing, 'Do it.', 'implement')).toBe('Do it.\n')
    expect(ladderReviewOf(refusing, 'none')).toContain('Launch no review agent')
  })

  it('a probe body that names the place of this client gets no second line, and the place of another client does not count', () => {
    expect(launchPromptOf(elsewhere, 'Read elsewhere/probe-skill.txt first.')).toBe('Read elsewhere/probe-skill.txt first.\n')
    expect(launchPromptOf(elsewhere, `Read ${TODAY['probe-skill']} first.`)).toContain('Прочитай elsewhere/probe-skill.txt целиком')
  })
})

describe('the role text of an adapter', () => {
  it.each([claudeClient, codexAdapter])('$id gives a file of the repository for every name', (client) => {
    for (const name of NAMES) {
      expect(client.roleText(name), name).toBe(TODAY[name])
      expect(existsSync(path.join(REPO_ROOT, TODAY[name])), name).toBe(true)
    }
  })

  it('the recorded client asks the adapter it opens at each use', () => {
    let current = elsewhere
    const { atEachUse } = recordedClient(() => current)
    expect(atEachUse.roleText('review-agent')).toBe('elsewhere/review-agent.txt')
    current = claudeClient
    expect(atEachUse.roleText('review-agent')).toBe(TODAY['review-agent'])
  })

  it('no prompt source names the client directory itself', () => {
    expect(PROMPT_SOURCES.filter(file => readFileSync(path.join(REPO_ROOT, file), 'utf8').includes(CLIENT_DIRECTORY))).toEqual([])
  })
})
