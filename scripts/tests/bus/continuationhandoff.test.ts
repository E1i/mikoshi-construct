import type { QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { SessionStart } from '../../nodes/launch/session-continuation.js'
import type { ProcessControl } from '../../nodes/restart/chain-process.js'
import type { MergeBench } from './merge-bench.js'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_STOPPED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_RUNTIME } from '../../core/layout/factory-paths.js'
import { eddiesJournalPath, reportPath } from '../../core/session/places.js'
import { BUILT_HANDOFF_HEADING, builtHandoff, continuationRefusal, eddiesEvidence, MAX_RESTARTS, NO_EDIT_MAP, sessionWrittenPart, stoppedOnSpend } from '../../nodes/launch/continuation.js'
import { gitChangedPaths, pathTokens } from '../../nodes/launch/launch-starter.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { asksNothing, sessionQuestions } from '../../nodes/launch/session-questions.js'
import { reportClosingOf } from '../../nodes/launch/tree-pr-format.js'
import { transcriptFile } from '../../ports/client/claude/transcript.js'
import { measuredOr } from '../../ports/client/contract.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { processGit } from '../../ports/git.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { HANDOFF_LIMIT } from '../../window/handoff-check.js'
import { claudeClient } from '../client/claude-client.js'
import { busOnFakeStore, handoffBuilderOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, sessionResultsOnFake, starterPortsOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..')
const HEADER_FILE = path.join(REPOSITORY_ROOT, FACTORY_RUNTIME.shiftHeader)

function treeFile(file: string): { content: string, mtimeMs: number } | null {
  return existsSync(file) ? { content: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs } : null
}

const TREE_READS = {
  commitsAhead: (worktree: string, base: string) => processGit.read(worktree, ['rev-list', '--count', `${base}..HEAD`]),
  changedPaths: gitChangedPaths,
}
const { handoffWrittenSince } = sessionResultsOnFake({ reportPath, treeFile, ...TREE_READS, refusal: continuationRefusal, eddiesJournalPath, evidence: eddiesEvidence })
const handoffBuilder = handoffBuilderOnFakeStore({
  reportPath,
  treeFile,
  built: builtHandoff,
  write: (file, text) => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  },
  ...TREE_READS,
  diff: (worktree, base) => processGit.read(worktree, ['diff', base]),
  lastSteps: (worktree, session) => measuredOr(claudeClient.measure({ session, cwd: worktree, env: process.env }).lastSteps, null),
})

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'continuationhandoff-'))
  roots.push(root)
  return root
}

interface LineOptions {
  missing?: string | null
  report?: string | null
  spendStopped?: boolean
}

interface AtLine {
  node: LaunchNodeOnFakeStore
  made: MergeBench
  order: string[]
  published: string[]
}

async function sessionAtLine(cardId: number, options: LineOptions = {}): Promise<AtLine> {
  const made = mergeBench()
  benches.push(made)
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` }, legacy: false })
  made.tick()
  const order: string[] = []
  const published: string[] = []
  let continued = 0
  const starter: SessionContinuer & { start: (card: QueuedCard) => { kind: 'started', card: StartedCard }, stop: () => void } = {
    start: card => ({ kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' } }),
    stop: () => {},
    continueFrom: (_card, from) => {
      continued += 1
      order.push('continued')
      return { kind: 'started', card: { ...from, session: `${from.session}-c${continued}` } }
    },
  }
  const exited: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => true, handedOff: () => false, atContextLine: () => true, warned: () => true, committed: () => true, collected: () => options.missing ?? null, reportOf: () => options.report ?? null, spendStopped: () => options.spendStopped ?? false, buildHandoff: () => order.push('built'), publish: card => published.push(card.session), disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
  made.tick()
  return { node, made, order, published }
}

function git(tree: string, ...args: string[]): string {
  return execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' }).trim()
}

function assistantLine(content: object[]): string {
  return JSON.stringify({ type: 'assistant', message: { content } })
}

const LEFTOVERS = { cardId: 1801, session: 's-1801', report: null, diff: 'diff --git a/x b/x', body: 'the body', steps: ['Edit x'], owesEditMap: false }

describe('the session at the context warn with no valid handoff', () => {
  it('a launch session at the context warn with no handoff continues in a fresh session with no push', async () => {
    const { node, made, order, published } = await sessionAtLine(1801)

    expect(node.stopOverdue()).toEqual([])

    expect(order).toEqual(['built', 'continued'])
    expect(published).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toMatchObject([{ session: 's-1801-c1', continuation: 1, from: 's-1801' }])
  })

  it('a session that left no report at all continues too, not a report-missing stop', async () => {
    const { node, made, order } = await sessionAtLine(1802, { missing: 'report-missing: no report was written there' })

    expect(node.stopOverdue()).toEqual([])

    expect(order).toEqual(['built', 'continued'])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('past MAX_RESTARTS the card stops with no push, says so and builds nothing over the last report', async () => {
    const { node, made, order, published } = await sessionAtLine(1803)

    for (let restart = 0; restart < MAX_RESTARTS; restart += 1) {
      expect(node.stopOverdue()).toEqual([])
      made.tick()
    }
    expect(node.stopOverdue()).toEqual([1803])

    expect(order.filter(step => step === 'built')).toHaveLength(MAX_RESTARTS)
    expect(published).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringContaining('continuation-limit') })])
  })

  it('a question in the report still goes to the owner and nothing continues over it', async () => {
    const { node, made, order, published } = await sessionAtLine(1804, { report: 'question: which one, the owner decides\n' })

    expect(node.stopOverdue()).toEqual([1804])

    expect(order).toEqual([])
    expect(published).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'question.agent' })])
  })

  it('a session stopped at its spend limit continues in a fresh session from its saved tree with no push', async () => {
    const { node, made, order, published } = await sessionAtLine(1805, { spendStopped: true })

    expect(node.stopOverdue()).toEqual([])

    expect(order).toEqual(['built', 'continued'])
    expect(published).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(made.db, CARD_CONTINUED)).toMatchObject([{ session: 's-1805-c1', continuation: 1, from: 's-1805' }])
  })

  it('a session stopped at its spend limit with a question in its report still goes to the owner', async () => {
    const { node, made, order, published } = await sessionAtLine(1806, { spendStopped: true, report: 'question: which one, the owner decides\n' })

    expect(node.stopOverdue()).toEqual([1806])

    expect(order).toEqual([])
    expect(published).toEqual([])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'question.agent' })])
  })
})

describe('the handoff the bus builds', () => {
  it('the handoff the bus builds carries the tree diff, the card body and the last steps', () => {
    const root = tempRoot()
    const tree = path.join(root, 'tree')
    mkdirSync(tree)
    git(tree, 'init', '--quiet')
    writeFileSync(path.join(tree, 'kept.txt'), 'before\n')
    git(tree, 'add', '.')
    git(tree, 'commit', '--quiet', '-m', 'base')
    const base = git(tree, 'rev-parse', 'HEAD')
    writeFileSync(path.join(tree, 'kept.txt'), 'after the session\n')
    writeFileSync(path.join(tree, 'untracked.txt'), 'new\n')
    const claudeHome = path.join(root, 'claude')
    const card: StartedCard = { session: 'session-1', worktree: tree, branch: 'feat/x', base, pid: 1, pgid: 1, contour: 'cheap' }
    const transcript = transcriptFile(claudeHome, tree, card.session)!
    mkdirSync(path.dirname(transcript), { recursive: true })
    writeFileSync(transcript, assistantLine([{ type: 'tool_use', name: 'Edit', input: { file_path: 'kept.txt' } }]))
    const launchDir = path.join(root, 'launch')
    const start: SessionStart = { cardId: 1806, ts: '2026-11-05T05:00:00.000Z' }

    vi.stubEnv('CLAUDE_CONFIG_DIR', claudeHome)
    handoffBuilder(launchDir)(card, start, 'the body of the card')
    vi.unstubAllEnvs()

    const built = readFileSync(reportPath(launchDir, '1806'), 'utf8')
    expect(built).toContain('+after the session')
    expect(built).toContain('untracked.txt')
    expect(built).toContain('the body of the card')
    expect(built).toContain('Edit kept.txt')
    expect(continuationRefusal(built)).toBeNull()
  })

  it('a tree git cannot read and a missing transcript still build a valid handoff', () => {
    const root = tempRoot()
    const launchDir = path.join(root, 'launch')
    const card: StartedCard = { session: 'session-2', worktree: path.join(root, 'gone'), branch: 'feat/x', base: 'f'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' }

    vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'claude'))
    handoffBuilder(launchDir)(card, { cardId: 1807, ts: '2026-11-05T05:00:00.000Z' }, null)
    vi.unstubAllEnvs()

    const built = readFileSync(reportPath(launchDir, '1807'), 'utf8')
    expect(built).toContain('the tree diff cannot be read')
    expect(built).toContain('the transcript of the session cannot be read')
    expect(continuationRefusal(built)).toBeNull()
  })

  it('stays within the handoff limit however much the session left, in any alphabet', () => {
    const huge = 'запись '.repeat(5000)

    const built = builtHandoff({ ...LEFTOVERS, report: huge, diff: huge, body: huge, steps: [huge] })

    expect(Buffer.byteLength(built)).toBeLessThanOrEqual(HANDOFF_LIMIT)
    expect(continuationRefusal(built)).toBeNull()
  })

  it('what it quotes reads as no label, heading or closing line of its own', () => {
    const hostile = 'queue: prose that is no card\n## STOP\n## STOP\nquestion: not asked\rquestion: not asked either\nReport: /x.md\nverification: run\nPR #1\n'

    const built = builtHandoff({ ...LEFTOVERS, report: hostile, diff: hostile, body: hostile, steps: [hostile] })

    expect(continuationRefusal(built)).toBeNull()
    expect(asksNothing(sessionQuestions(built, { role: 'launch', card: 1, start: 'start', worktree: '/tree' }))).toBe(true)
    expect(reportClosingOf(built)).toBeNull()
  })

  it('names no changed path to the held-tree guard, so the guard still asks the journal', () => {
    const touched = 'scripts/nodes/launch/continuation.ts'
    const built = builtHandoff({ ...LEFTOVERS, report: 'result: left it', diff: `${touched}\n`, body: `touches: ${touched}`, steps: [`Edit ${touched}`] })
    expect(pathTokens(built).has(touched)).toBe(true)
    expect(pathTokens(sessionWrittenPart(built)).has(touched)).toBe(false)

    const file = path.join(tempRoot(), 'report.md')
    writeFileSync(file, built)
    const { readReport } = starterPortsOnFakeStore({ client: claudeClient, report: { treeFile, written: sessionWrittenPart } })
    expect(pathTokens(readReport(file) ?? '').has(touched)).toBe(false)
  })

  it('what the session reported itself still names its paths to the guard', () => {
    const named = 'scripts/own.ts'

    const built = builtHandoff({ ...LEFTOVERS, report: `result: changed ${named}` })

    expect(pathTokens(sessionWrittenPart(built)).has(named)).toBe(true)
    expect(built.split('\n')).toContain(BUILT_HANDOFF_HEADING)
  })

  it('a second build quotes only what the session wrote, never the previous build', () => {
    const first = builtHandoff({ ...LEFTOVERS, body: 'the first body' })

    const second = builtHandoff({ ...LEFTOVERS, report: first, body: 'the second body' })

    expect(second).not.toContain('the first body')
    expect(second.split('\n').filter(line => line === BUILT_HANDOFF_HEADING)).toHaveLength(1)
  })
})

const RECORDED = [
  '#1801 a-card [implement/construct/S/cheap/auto]',
  'current card: #1801',
  'queue: #1801, #1802',
  'done: the parser is written',
  'not done: its test',
  'delegation: nobody',
  'next task: write the test of the parser',
  'local decisions: the parser is a pure function',
  'owner waits: Q7',
  'decisions: none',
  'intake tokens: 1200',
  'stop reason: the context warn',
  'continue when: at once',
]

function without(...labels: string[]): string[] {
  return RECORDED.filter(line => !labels.some(label => line.startsWith(`${label}:`)))
}

function builtFrom(report: string, rest: Partial<typeof LEFTOVERS> = {}): string {
  return builtHandoff({ ...LEFTOVERS, ...rest, report })
}

function busPart(built: string): string[] {
  const lines = built.split('\n')
  return lines.slice(lines.indexOf(BUILT_HANDOFF_HEADING) + 1)
}

function padded(lines: readonly string[], bytes: number): string {
  const text = `${lines.join('\n')}\n`
  const words = 'a note the session learned\n'.repeat(400)
  return `${text}${words.slice(0, bytes - Buffer.byteLength(text))}`
}

describe('the text of a refused handoff', () => {
  it('a refused handoff of 5021 bytes reaches the next session whole', () => {
    const report = padded(without('owner waits'), 5021)
    const huge = 'line of evidence\n'.repeat(2000)
    expect(Buffer.byteLength(report)).toBe(5021)
    expect(continuationRefusal(report)).not.toBeNull()

    const built = builtFrom(report, { diff: huge, body: huge, steps: [huge] })

    expect(sessionWrittenPart(built)).toBe(report)
    expect(built).not.toContain('of the session\'s text is cut')
    expect(continuationRefusal(built)).toBeNull()
  })

  it('the bus fills only the fields the session left out or wrote wrong', () => {
    const report = [...without('owner waits', 'queue', 'done'), 'queue: the next one', 'done:', '- the parser'].join('\n')

    const built = builtFrom(report)

    expect(sessionWrittenPart(built)).toBe(report.replace('queue: the', '> queue: the').replace('done:\n', '> done:\n'))
    const filled = busPart(built).slice(0, busPart(built).findIndex(line => line.startsWith('## ')))
    expect(filled).toEqual([
      'queue: #1801',
      'done: the check refused this field as the session wrote it; read it at its quoted line above; the tree diff is what it left',
      'owner waits: not recorded by the session',
    ])
    expect(continuationRefusal(built)).toBeNull()
  })

  it('adds no field to a session text the check accepts in every field', () => {
    const report = [...RECORDED, '## STOP', 'one', '## STOP', 'two', 'prev: none', 'prev: none'].join('\n')

    const built = builtFrom(report)

    expect(sessionWrittenPart(built)).toBe([...RECORDED, '## STOP', 'one', '> ## STOP', 'two', 'prev: none', '> prev: none'].join('\n'))
    expect(busPart(built)[0]).toBe('## last steps of the session')
    expect(continuationRefusal(built)).toBeNull()
  })

  it.each(['question: which one', 'window-question: which one', 'Report: /x.md', 'verification: run', 'PR #1', 'no PR', '```question', '~~~ question', 'QUESTION: which one', 'Verification: run', 'NO PR'])('keeps the closing line %s as a quoted line, and the queue above it stays the session\'s', (closing) => {
    const report = [...without('queue'), 'queue: #1801, #1802', closing].join('\n')

    const built = builtFrom(report)

    expect(sessionWrittenPart(built).split('\n').slice(-3)).toEqual(['queue: #1801, #1802', 'quoted by the bus:', `> ${closing}`])
    expect(busPart(built).filter(line => line.startsWith('queue:'))).toEqual([])
    expect(continuationRefusal(built)).toBeNull()
    expect(asksNothing(sessionQuestions(built, { role: 'launch', card: 1, start: 'start', worktree: '/tree' }))).toBe(true)
    expect(reportClosingOf(built)).toBeNull()
  })

  it('writes one line before several quoted lines in a row under the queue', () => {
    const built = builtFrom([...without('queue'), 'queue: #1801', 'PR #1', 'verification: run', 'no PR'].join('\n'))

    expect(sessionWrittenPart(built).split('\n').slice(-5)).toEqual(['queue: #1801', 'quoted by the bus:', '> PR #1', '> verification: run', '> no PR'])
    expect(continuationRefusal(built)).toBeNull()
  })

  it('leaves a note that only begins like a closing line unquoted', () => {
    const report = [...RECORDED, 'PR #1 is merged', 'no PR yet'].join('\n')

    expect(sessionWrittenPart(builtFrom(report))).toBe(report)
  })

  it('quotes a second in-flight and keeps the first', () => {
    const report = [...RECORDED, 'in-flight: #1801 build', 'in-flight: #1802 build']

    const built = builtFrom(report.join('\n'))

    expect(sessionWrittenPart(built)).toBe([...report.slice(0, -1), '> in-flight: #1802 build'].join('\n'))
    expect(continuationRefusal(built)).toBeNull()
  })

  it.each([
    ['done', 'the tree diff is what it left'],
    ['not done', 'compare the card body with the tree diff'],
    ['next task', 'compare the card body with the tree diff, finish what the card still asks, then write the shift report'],
    ['local decisions', 'read them from the diff'],
  ])('says where to find what the session left out of "%s"', (label, hint) => {
    expect(busPart(builtFrom(without(label).join('\n')))[0]).toBe(`${label}: not recorded by the session; ${hint}`)
  })

  it('quotes a second queue and keeps the first, and quotes a queue whose block holds prose', () => {
    const twice = builtFrom([...RECORDED, 'queue: #9'].join('\n'))
    const prose = builtFrom([...without('queue'), '## queue', '- #1801', 'then the rest', 'note: x'].join('\n'))

    expect(twice).toContain('\nqueue: #1801, #1802\n')
    expect(twice).toContain('\n> queue: #9\n')
    expect(prose).toContain('\n> ## queue\n- #1801\nthen the rest\nnote: x\n')
    expect(busPart(prose)[0]).toBe('queue: #1801')
    expect([twice, prose].map(built => continuationRefusal(built))).toEqual([null, null])
  })

  it('cuts only the end of a longer text, at a word, and says how many bytes it kept of how many', () => {
    const report = padded(RECORDED, 7000)

    const built = builtFrom(report)

    const lines = sessionWrittenPart(built).split('\n')
    const kept = lines.slice(0, -1).join('\n')
    expect(lines.at(-1)).toBe(`> ... the end of the session's text is cut: kept ${Buffer.byteLength(kept)} of 7000 bytes`)
    expect(report.startsWith(kept)).toBe(true)
    expect(report.slice(kept.length)).toMatch(/^\s/)
    expect(Buffer.byteLength(built)).toBeGreaterThan(HANDOFF_LIMIT - 200)
    expect(continuationRefusal(built)).toBeNull()
  })

  it.each([1500, 3000, 30000])('fills the handoff when each of %i lines has to be quoted', (count) => {
    const built = builtFrom('PR #1\n'.repeat(count))

    const kept = Number(/is cut: kept (\d+) of/.exec(built)?.[1])
    expect(kept).toBeGreaterThan(3000)
    expect(Buffer.byteLength(built)).toBeGreaterThan(HANDOFF_LIMIT - 200)
    expect(continuationRefusal(built)).toBeNull()
  })

  it('a field cut off with the end is filled and is not called unrecorded', () => {
    const built = builtFrom(`${padded(without('done'), 6500)}\ndone: the last line`)

    expect(built).toContain('\ndone: not in the part of the session\'s text kept above; the tree diff is what it left\n')
    expect(continuationRefusal(built)).toBeNull()
  })

  it.each(Array.from({ length: 24 }, (_, at) => 5380 + at * 25))('passes the check wherever the cut falls: fields after %i bytes', (bytes) => {
    const built = builtFrom(`${'п'.repeat(20)} ${'x '.repeat((bytes - 41) / 2)}\n${RECORDED.join('\n')}\n## STOP\nPR #1\n`)

    expect(continuationRefusal(built)).toBeNull()
    expect(built).not.toMatch(/^queue: .*#(?!180[12]\b)/m)
  })

  it('a second build changes nothing of what the first kept', () => {
    const reports = [
      [...without('owner waits'), 'queue: prose', 'verification: run', '## STOP', '## STOP'].join('\n'),
      padded([...without('done'), 'PR #1'], 9000),
    ]
    for (const report of reports) {
      const first = builtFrom(report)

      const second = builtFrom(first)

      expect(second).toBe(first)
      expect(second).not.toContain('> > ')
    }
  })

  it('a second build that must cut again still names the bytes of the first text', () => {
    const first = builtFrom(padded(without('done'), 9000))

    const second = builtFrom(first, { session: 's'.repeat(400) })
    const longer = builtHandoff({ ...LEFTOVERS, session: 's'.repeat(400), report: builtFrom(padded(without('done', 'stop reason'), 9000)) })

    expect(second.match(/the end of the session's text is cut/g)).toHaveLength(1)
    expect(longer.match(/the end of the session's text is cut: kept \d+ of 9000 bytes/g)).toHaveLength(1)
    expect(continuationRefusal(longer)).toBeNull()
  })

  it('an empty report counts as none', () => {
    expect(builtFrom(' \n')).toBe(builtHandoff(LEFTOVERS))
    expect(sessionWrittenPart(builtHandoff(LEFTOVERS))).toBe('')
    expect(builtHandoff(LEFTOVERS)).toContain('the session left no report')
  })
})

describe('the evidence after the text of the session', () => {
  const huge = 'evidence '.repeat(2000)
  const headings = (built: string): string[] => busPart(built).filter(line => line.startsWith('## '))

  it('gives the remaining bytes to the last steps, then the diff, then the body', () => {
    expect(headings(builtFrom(RECORDED.join('\n')))).toEqual(['## last steps of the session', '## tree diff', '## card body'])

    const cutDiff = builtFrom(RECORDED.join('\n'), { diff: huge, body: huge })

    expect(headings(cutDiff)).toEqual(['## last steps of the session', '## tree diff', '## card body: left out, read it whole in the task'])
    expect(cutDiff).toContain('\n> Edit x\n')
    expect(cutDiff).toContain('\n> ... cut here, read it whole in the tree\n')
    expect(Buffer.byteLength(cutDiff)).toBe(HANDOFF_LIMIT)
  })

  it('leaves a part out rather than keep fewer than 100 bytes of it', () => {
    const keptSteps = Array.from({ length: 500 }, (_, at) => builtFrom(padded(RECORDED, 5300 + at), { diff: huge, body: huge, steps: [huge] }))
      .map(built => /## last steps of the session\n([\s\S]*?)\n> \.\.\. cut here/.exec(built)?.[1].length ?? null)

    expect(keptSteps).toContain(null)
    expect(Math.min(...keptSteps.filter(kept => kept !== null))).toBe(100)
  })

  it('cuts the body last and leaves out what has no room', () => {
    expect(builtFrom(RECORDED.join('\n'), { body: huge })).toContain('\n> ... cut here, read it whole in the task\n')
    expect(headings(builtFrom(padded(RECORDED, 5800), { diff: huge, body: huge, steps: [huge] }))).toEqual([
      '## last steps of the session: left out, read it whole in the transcript of the session',
      '## tree diff: left out, read it whole in the tree',
      '## card body: left out, read it whole in the task',
    ])
  })
})

const EDIT_MAP = [
  '## edit map',
  '- scripts/own.ts · parse · split the parser: one part per rule · done',
  '- scripts/tests/own.test.ts · lines 4-9 · add the empty case · todo',
]
const MISSING_MAP = /^handoff-invalid: \[handoff:check\] missing: edit map \(edit-map, what continuing needs\)$/

describe('the edit map of a session', () => {
  it('a session that edited no code hands over no handoff without an edit map', () => {
    const root = tempRoot()
    const tree = path.join(root, 'tree')
    const launchDir = path.join(root, 'launch')
    mkdirSync(path.join(tree, '.changeset'), { recursive: true })
    mkdirSync(path.join(tree, '.construct'))
    mkdirSync(launchDir)
    git(tree, 'init', '--quiet')
    git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'base')
    const card: StartedCard = { session: 's-1801', worktree: tree, branch: 'feat/x', base: git(tree, 'rev-parse', 'HEAD'), pid: 1, pgid: 1, contour: 'cheap' }
    const start: SessionStart = { cardId: 1801, ts: '2026-11-05T05:00:00.000Z' }
    const accepted = (lines: readonly string[], from = card): boolean => {
      writeFileSync(reportPath(launchDir, '1801'), lines.join('\n'))
      return handoffWrittenSince(launchDir)(from, start)
    }
    writeFileSync(path.join(tree, '.changeset', 'a.md'), 'a note\n')
    writeFileSync(path.join(tree, '.construct', 'report.md'), 'the report\n')

    expect(accepted(RECORDED)).toBe(false)
    expect(accepted([...RECORDED, ...EDIT_MAP])).toBe(true)
    expect(accepted(RECORDED, { ...card, worktree: path.join(root, 'gone') })).toBe(true)

    writeFileSync(path.join(tree, 'own.ts'), 'edited\n')
    expect(accepted(RECORDED)).toBe(true)
    git(tree, 'add', 'own.ts')
    git(tree, 'commit', '--quiet', '-m', 'work')
    expect(accepted(RECORDED)).toBe(true)
  })

  it('the refusal of a handoff without the mandatory map names the field, and none is asked where the session edited', () => {
    expect(continuationRefusal(RECORDED.join('\n'), true)).toMatch(MISSING_MAP)
    expect(continuationRefusal(RECORDED.join('\n'), false)).toBeNull()
    expect(continuationRefusal([...without('done'), ...EDIT_MAP].join('\n'), true)).toMatch(/missing: done/)
  })

  it.each([
    ['no place', []],
    ['a place with no state', ['- scripts/own.ts · parse · split it']],
    ['a place with another state', ['- scripts/own.ts · parse · split it · later']],
    ['a place with no symbol', ['- scripts/own.ts · split it · todo']],
    ['a place with an empty part', ['- scripts/own.ts ·  · split it · todo']],
    ['one place in the form and one out of it', [EDIT_MAP[1]!, '- the rest']],
    ['prose', ['I read the parser']],
    ['the words of the bus', [NO_EDIT_MAP]],
  ])('a map with %s is refused', (_, places) => {
    expect(continuationRefusal([...RECORDED, '## edit map', ...places].join('\n'), true)).toMatch(MISSING_MAP)
  })

  it('reads the map among the other fields, with empty lines in it and a separator in what to do', () => {
    const map = ['## edit map', '', EDIT_MAP[1]!, '', '- a.ts · b · join x · y · todo', '']
    expect(continuationRefusal([RECORDED[0]!, ...map, ...RECORDED.slice(1)].join('\n'), true)).toBeNull()
    expect(continuationRefusal([...RECORDED, ...map, '## notes', '- a note'].join('\r\n'), true)).toBeNull()
  })

  it('the edit map a session wrote reaches the next session whole', () => {
    const map = EDIT_MAP.join('\n')
    const refused = [...without('done'), ...EDIT_MAP]
    const longEnd = `${padded(without('done'), 9000)}\n${map}\nresult: stopped`
    const longStart = padded(refused, 9000)
    for (const report of [refused.join('\n'), longEnd, longStart]) {
      const built = builtFrom(report, { owesEditMap: true })

      expect(sessionWrittenPart(built)).toContain(`\n${map}`)
      expect(built.split('\n').filter(line => line === '## edit map')).toHaveLength(1)
      expect(built).not.toContain(NO_EDIT_MAP)
      expect(Buffer.byteLength(built)).toBeLessThanOrEqual(HANDOFF_LIMIT)
      expect(continuationRefusal(built, true)).toBeNull()
      expect(builtFrom(built, { owesEditMap: true })).toBe(built)
    }
    expect(sessionWrittenPart(builtFrom(longEnd)).split('\n').slice(-4)).toEqual([...EDIT_MAP, expect.stringMatching(/^> \.\.\. the end of the session's text is cut: kept \d+ of \d+ bytes$/)])
  })

  it('a map longer than the handoff keeps whole places from its start', () => {
    const places = Array.from({ length: 200 }, (_, at) => `- scripts/own-${at}.ts · parse · split the parser of the rule · todo`)

    const built = builtFrom([...RECORDED, '## edit map', ...places].join('\n'), { owesEditMap: true })

    const kept = sessionWrittenPart(built).split('\n').filter(line => line.startsWith('- '))
    expect(kept.length).toBeGreaterThan(50)
    expect(kept).toEqual(places.slice(0, kept.length))
    expect(sessionWrittenPart(built).startsWith(`${RECORDED.join('\n')}\n## edit map\n`)).toBe(true)
    expect(Buffer.byteLength(built)).toBeLessThanOrEqual(HANDOFF_LIMIT)
    expect(continuationRefusal(built, true)).toBeNull()
  })

  it('the bus says that the session recorded no map only where the map is mandatory', () => {
    const bare = builtFrom(RECORDED.join('\n'), { owesEditMap: true })
    const malformed = builtFrom([...RECORDED, '## edit map', '- the parser'].join('\n'), { owesEditMap: true })
    const nothing = builtHandoff({ ...LEFTOVERS, owesEditMap: true })

    for (const built of [bare, malformed, nothing]) {
      expect(built).toContain(`\n## edit map\n${NO_EDIT_MAP}\n`)
      expect(continuationRefusal(built, true)).toBeNull()
    }
    expect(sessionWrittenPart(malformed)).toContain('\n## edit map\n- the parser')
    expect(builtFrom(RECORDED.join('\n'))).not.toContain('edit map')
  })
})

function stepsRead(transcript: string): string[] | null {
  const home = tempRoot()
  const file = transcriptFile(home, '/tree', 'stepped-session')!
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, transcript)
  vi.stubEnv('CLAUDE_CONFIG_DIR', home)
  const { lastSteps } = claudeClient.reading({ session: 'stepped-session', cwd: '/tree', stdoutPath: null, stderrPath: null, exitCode: null })
  vi.unstubAllEnvs()
  return lastSteps
}

describe('the last steps of a session', () => {
  it('reads tool uses and text of the assistant only, the latest last, and survives a broken line', () => {
    const transcript = [
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'a prompt' }] } }),
      '{ not json',
      assistantLine([{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'first\nsaid' }]),
      assistantLine([{ type: 'tool_use', name: 'Bash', input: { command: 'pnpm lint', description: 'Run lint' } }, { type: 'tool_use', name: 'ToolSearch', input: {} }]),
    ].join('\n')

    expect(stepsRead(transcript)).toEqual(['first said', 'Bash Run lint', 'ToolSearch'])
  })

  it('keeps only the latest twelve', () => {
    const transcript = Array.from({ length: 20 }, (_, at) => assistantLine([{ type: 'text', text: `step ${at}` }])).join('\n')

    const steps = stepsRead(transcript)

    expect(steps).toHaveLength(12)
    expect(steps?.at(-1)).toBe('step 19')
  })
})

describe('the spend stop at the line', () => {
  it('is a budget-stop of this session at the spend level, and a context stop is not', () => {
    const root = tempRoot()
    const journal = eddiesJournalPath(root)
    mkdirSync(path.dirname(journal), { recursive: true })
    writeFileSync(journal, [{ event: 'budget-stop', level: 'session-context', session_id: 's' }, { event: 'budget-warn', level: 'session-spend', session_id: 's' }, { event: 'budget-stop', level: 'session-spend', session_id: 'other' }].map(line => JSON.stringify(line)).join('\n'))

    expect(stoppedOnSpend(root, 's')).toBe(false)
    expect(stoppedOnSpend(root, 'other')).toBe(true)
    expect(stoppedOnSpend(path.join(root, 'no-tree'), 's')).toBe(false)
  })
})

describe('the header', () => {
  it('states the form the bus reads at the context warn, with the limit the check holds', () => {
    expect(readFileSync(path.join(REPOSITORY_ROOT, 'scripts/nodes/launch/launch-root.ts'), 'utf8')).toContain(`export const HEADER_FILE = path.join(import.meta.dirname, '..', '..', '..', FACTORY_RUNTIME.shiftHeader)`)
    expect(existsSync(HEADER_FILE)).toBe(true)
    const header = readFileSync(HEADER_FILE, 'utf8')

    expect(header).toContain(`${HANDOFF_LIMIT} bytes at most`)
    expect(header).toContain('The form the bus reads')
    expect(header).toContain('the bus keeps the text you wrote, cuts its end only past the\n  limit, and fills the fields you left out or wrote wrong')
    expect(header).not.toContain('minimal handoff')
    expect(header).not.toContain('a report without a\n  valid handoff stops the card')
  })
})
