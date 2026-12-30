import type { DatabaseSync } from 'node:sqlite'
import type { ShiftTask } from '../../../../src/card/task-file.js'
import type { BusEvent } from '../../../core/db.js'
import type { LadderSteps } from '../../../ladder/ladder-starter.js'
import type { CardStarter, StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { LaunchNodeParts } from '../../../nodes/launch/launch-root.js'
import type { ShiftCardStarter, StarterPorts } from '../../../nodes/launch/launch-starter.js'
import type { RoleStamp } from '../../../ports/client/contract.js'
import type { QueuedTask } from '../bus-fake.js'
import type { NodeOnBothBuses } from './shared.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it, vi } from 'vitest'
import { readBodyCard } from '../../../../src/card/grammar.js'
import { parkingFileText, parseParkingFile } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent, HEARTBEATS, openBus } from '../../../core/db.js'
import { CARD_DECISIONS_HEADING, withCardDecisions } from '../../../core/decisions/card-decisions.js'
import { EITHER_JOURNAL, events } from '../../../core/events-query.js'
import { CARD_ADMITTED, CARD_STOPPED, DECISION_RECORDED, NODE_DETECTED, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER } from '../../../core/events/events.js'
import { machineBusPath } from '../../../core/layout/bus-path.js'
import { HANDOFF_DIR_VARIABLE, handoffDirOf } from '../../../core/layout/handoff-dir.js'
import * as leaseModule from '../../../core/lease.js'
import { nodeProcess } from '../../../core/node.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { MachineSessions } from '../../../core/quality/machine-sessions.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { reduce } from '../../../core/reducer.js'
import { nodeRepositoryOf } from '../../../core/repositories/node-repository.js'
import { TICK_MS } from '../../../core/session/cadence.js'
import { HANDOFF_FIELDS } from '../../../core/session/handoff-fields.js'
import { eddiesJournalPath, exitCodePath, reportPath, treeReportPath } from '../../../core/session/places.js'
import { Rejection } from '../../../core/stored.js'
import { approvalSha256, canonicalImplementText } from '../../../ladder/approval.js'
import { ghostJournalAt, recordGhostLine } from '../../../ladder/journal.js'
import { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../../ladder/ladder.js'
import { reviewOf } from '../../../ladder/verdict.js'
import { builtHandoff, continuationRefusal, CONTINUE_PROMPT, eddiesEvidence, NO_EDIT_MAP, sessionWrittenPart } from '../../../nodes/launch/continuation.js'
import { launchWaitsOf } from '../../../nodes/launch/lane-assign.js'
import { launchSource } from '../../../nodes/launch/launch-candidates.js'
import { admissionIn, busAdmission, CARD_TEXT_HEADING, continuedOnCardText, eddiesWarned, handoffBuilder, handoffLadderSteps, handoffWrittenSince, hasCommitsAhead, launchNodeBuilder, launchPlaces, publishedTreePr, readTreeFile, realStarterPorts, repoHandoffEnv, repoLadderSteps, reportCollector, reportResultLine, reportSince, reportWrittenSince, runWithdrawLegacy, shiftLaunchRun, takingParts } from '../../../nodes/launch/launch-root.js'
import { gitChangedPaths, SessionTaking, spawnDetached } from '../../../nodes/launch/launch-starter.js'
import { LEGACY_REASON, withdrawLegacyLaunchTasks } from '../../../nodes/launch/launch-withdraw.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { renderPrompt } from '../../../nodes/launch/prompt.js'
import { collectReport, missingReportDetail, recordedExitCode } from '../../../nodes/launch/report-collect.js'
import { LAUNCH_NODE } from '../../../nodes/node-rows.js'
import { InMemoryPrograms } from '../../../ports/child-process.js'
import { carryTranscript, transcriptFile } from '../../../ports/client/claude/transcript.js'
import { measuredOr } from '../../../ports/client/contract.js'
import { processGit } from '../../../ports/git.js'
import { fixedThermal } from '../../../ports/host-thermal.js'
import { readyForSession } from '../../../ports/prepare-tree.js'
import { cardSessionOverlay, cardSizeIn, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, sessionEnv, WINDOW_VARIABLE } from '../../../ports/session.js'
import { HTTPS_ORIGIN_ENV, launchDirOf } from '../../../ports/tree-publish.js'
import { WORKTREE_HOME_VARIABLE } from '../../../ports/worktree-home.js'
import { builtEntryOf } from '../../../supervisor/bg.js'
import { busProjections, LAUNCH_BUS, nodeSupply, openComposedBus } from '../../../supervisor/composition.js'
import { heartbeatEnv, ROLE_STAMP_VARIABLE } from '../../../supervisor/heartbeat.js'
import { slotsVariable } from '../../../supervisor/scheduler.js'
import { claudeClient } from '../../client/claude-client.js'
import { LaunchNode } from '../../nodes/nodes-over-their-bus.js'
import { questionBlock } from '../../nodes/question-report.js'
import * as fakeModule from '../bus-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, BUS_CONTRACT as FAKE_CONTRACT, LAUNCH_BUS as FAKE_LAUNCH, mergeBench } from '../merge-bench.js'
import { ACTOR, answerOf, at, benchesClosedAfterEach, CARD, CARDS, event, FAKE_SUPPLY, FAKE_TASK_BUS, HEAD, NODE_RUNS, NOW, onPr, onTheFixedTime, portAt, scratchHome, seeded, SILENT_MS, storedEvents, withoutTheProcessOfTheNode } from './shared.js'

export function launchSourceOnTheFake(): ReturnType<typeof launchSource<DatabaseSync>> {
  return launchSource(FAKE_LAUNCH.launches, () => Date.now())
}

export function launchWaitsOnTheFake(db: DatabaseSync): ReturnType<typeof launchWaitsOf> {
  return launchWaitsOf(FAKE_LAUNCH.launches(db), Date.now)
}

export function launchNodes(): NodeOnBothBuses {
  return { real: LaunchNode, fake: fakeModule.LaunchNodeOnFakeStore }
}

export function launchCases(): void {
  describe('the answer, launch and board readings of the fake answer as the real ones', () => {
    it('the launch bus reads the lane and the admission that replaces a generation', () => {
      const db = seeded()
      const read = (bus: Pick<typeof FAKE_LAUNCH, 'latestAssignment' | 'currentLane' | 'replacingAdmission'>): unknown => [
        [CARD, 8, 9].map(card => [bus.latestAssignment(db, card), bus.currentLane(db, card)]),
        [undefined, 'admission-1', 'admission-1:decision-3', 'admission-2', 'by-hand'].map(generation => bus.replacingAdmission(db, CARD, generation)),
      ]
      expect(read(FAKE_LAUNCH)).toEqual(read(LAUNCH_BUS))
      expect(FAKE_LAUNCH.replacingAdmission(db, CARD, 'admission-1')).toBe('admission-2')
      db.close()
    })
  })

  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-parts-')
    const REFUSED_CARD = 8
    const LATER_CARD = 9
    const STEP_LINE_START = '[bus:launch] launch:'

    type NodeRun = Pick<fakeModule.FakeNodeRun, 'pause' | 'signal'>
    type BuiltNode = (parts: LaunchNodeParts) => (run: NodeRun) => Promise<void>

    const REAL_NODE: BuiltNode = (parts) => {
      const node = new LaunchNode(parts)
      return run => node.run({ ...run, supply: nodeSupply() })
    }
    const FAKE_NODE: BuiltNode = (parts) => {
      const node = new fakeModule.LaunchNodeOnFakeStore({ rejection: Rejection, bus: FAKE_LAUNCH, duty: LaunchDuty, declared: LAUNCH_NODE }, parts)
      return run => node.run({ ...run, supply: FAKE_SUPPLY })
    }

    interface Launched {
      started: number[]
      said: string[]
      events: unknown[]
      tasks: unknown[]
      beats: unknown[]
    }

    async function launchedBy(built: BuiltNode, over: Partial<LaunchNodeParts>): Promise<Launched> {
      const bench = mergeBench()
      const started: number[] = []
      const said: string[] = []
      const spoken = vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
      const starter: CardStarter = {
        start: ({ cardId }) => {
          started.push(cardId)
          return cardId === REFUSED_CARD
            ? { kind: 'refused', denial: { kind: 'technical', reason: 'start_failed', detail: 'no tree' } }
            : { kind: 'started', card: { session: `s-${cardId}`, worktree: `/trees/mc-${cardId}`, branch: `feat/card-${cardId}`, base: HEAD, pid: 4242, pgid: 4242 } }
        },
        stop: () => {},
      }
      const admitted = (cardId: number, lane: string): void => {
        appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${cardId}`, cardId, payload: { lane, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` } }))
        reduce(bench.db, 'pending', busProjections())
      }
      admitted(CARD, 'lane-a')
      admitted(REFUSED_CARD, 'lane-b')
      const run = built({ silentMs: SILENT_MS, db: bench.db, starter, clock: bench.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => true, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), ...over })
      for (let pass = 0; pass < NODE_RUNS; pass += 1) {
        const controller = new AbortController()
        await run({ pause: async () => controller.abort(), signal: controller.signal })
        bench.clock.advance(TICK_MS)
        if (pass === 0)
          admitted(LATER_CARD, 'lane-c')
      }
      const launched = {
        started,
        said: said.filter(line => line.startsWith(STEP_LINE_START)),
        events: events(bench.db, { legacy: EITHER_JOURNAL }).map(withoutTheProcessOfTheNode),
        tasks: bench.db.prepare('SELECT task_key, state, lease_gen, lease_until, failures FROM tasks ORDER BY id').all(),
        beats: bench.db.prepare(`SELECT * FROM ${HEARTBEATS} WHERE process = ?`).all(nodeProcess('launch')),
      }
      spoken.mockRestore()
      bench.close()
      return launched
    }

    it.each<[string, Partial<LaunchNodeParts>]>([
      ['live', {}],
      ['in shadow', { mode: 'shadow' }],
      ['on a low disk', { disk: () => ({ bavail: 0, bsize: 1 }) }],
      ['on one slot', { env: { [slotsVariable('launch')]: '1' } }],
    ])('the launch node takes, starts, denies and records as the real one does: %s', async (_name, over) => {
      const real = await launchedBy(REAL_NODE, over)
      expect(await launchedBy(FAKE_NODE, over)).toEqual(real)
      expect(real.beats).toHaveLength(1)
      expect(real.events).toContainEqual(expect.objectContaining({ type: NODE_DETECTED, card_id: CARD }))
      expect(real.events).toContainEqual(expect.objectContaining({ type: NODE_DETECTED, card_id: LATER_CARD, data: expect.objectContaining({ via: 'event' }) as unknown }))
    })

    it('a live launch node starts the card it can and denies the one it cannot', async () => {
      const { started, said, tasks } = await launchedBy(FAKE_NODE, {})
      expect(started).toContain(CARD)
      expect(started).toContain(REFUSED_CARD)
      expect(said).toContainEqual(expect.stringContaining('started session s-7'))
      expect(said).toContainEqual(expect.stringContaining('denied (technical, start_failed): no tree'))
      expect(tasks).toContainEqual(expect.objectContaining({ state: 'completed' }))
    })
  })

  describe('the intake, recut, task start, session, watch and starter parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-roots-')
    const CARD_LINE = `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`
    const STAMP: RoleStamp = { role: 'launch', role_version: 900, instruction_sha: 'd'.repeat(64) }

    it('the starter ports cut a tree, set the environment of a session and prepare its tree as the real ones do', () => {
      const root = scratch()
      const installed = path.join(root, 'installed')
      const busPath = path.join(root, 'bus.db')
      const cuts = path.join(root, 'cuts.jsonl')
      mkdirSync(installed)
      writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ type: 'module', scripts: { 'task:start': 'node --import tsx scripts/cli/task-start-root.ts' } }))
      const entry = builtEntryOf(installed, 'task:start')
      mkdirSync(path.dirname(entry), { recursive: true })
      const marks = [WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]
      writeFileSync(entry, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(cuts)}, JSON.stringify({ args: process.argv.slice(2), marks: ${JSON.stringify(marks)}.map(mark => process.env[mark]) }) + '\\n')\n`)
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees'), ...Object.fromEntries(marks.map(mark => [mark, 'a window'])) }
      const bodyOf = (id: number): string | null => id === CARD ? CARD_LINE : null
      const header = 'card {{card}} on {{branch}}'
      const said = vi.spyOn(console, 'error').mockImplementation(() => {})
      const prepared: string[] = []
      const prepare = (tree: string): void => {
        prepared.push(tree)
        throw new Error('ERR_PNPM_OUTDATED_LOCKFILE')
      }
      const parsed = readBodyCard(CARD_LINE)
      if (parsed.kind !== 'card')
        throw new Error(parsed.reason)
      const shiftTask: ShiftTask = { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['src/a.ts'], body: 'Change a.', continue: 'stop' }
      const places = { worktree: '/trees/mc-7', report: '/reports/7.md', gate: { prepush: ['pnpm lint'] } } as unknown as Parameters<StarterPorts['prompt']>[1]
      const started = (ports: StarterPorts, name: string): unknown => {
        const tree = path.join(root, 'locked')
        mkdirSync(path.join(tree, 'node_modules'), { recursive: true })
        writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
        const log = path.join(root, name, 'log-7.txt')
        ports.spawnDetached({ command: 'true', args: [], cwd: tree, env: { PATH: process.env.PATH }, input: '', log })
        return { cut: ports.cut(shiftTask), envs: [ports.envOf(CARD, STAMP), ports.envOf(404)], prompt: ports.prompt(shiftTask, places), logged: existsSync(log), prepared: prepared.splice(0), said: said.mock.calls.splice(0) }
      }
      const real = started(realStarterPorts(claudeClient, root, env, header, () => 'u', bodyOf, () => [], installed, busPath, prepare), 'real')
      const fake = started(fakeModule.starterPortsOnFakeStore({
        client: claudeClient,
        bodyOf,
        header: { text: header, render: renderPrompt },
        session: { repo: root, env, originEnv: HTTPS_ORIGIN_ENV, sizeIn: cardSizeIn, overlay: cardSessionOverlay, sessionEnv, heartbeatEnv },
        spawn: { prepare, ready: readyForSession, detached: spawnDetached },
        cut: { env, busPath, windowMarks: marks, taskStart: (args, cutEnv) => execFileSync(process.execPath, [entry, ...args.filter(arg => arg !== '--silent' && arg !== 'task:start')], { cwd: root, env: cutEnv, encoding: 'utf8' }) },
      }), 'fake')
      expect(fake).toEqual(real)
      const [realCut, fakeCut] = readFileSync(cuts, 'utf8').trim().split('\n').map(line => JSON.parse(line) as unknown)
      expect(fakeCut).toEqual(realCut)
      expect(realCut).toEqual({ args: ['feat/a-card', '--card', CARD_LINE], marks: ['', '', ''] })
      expect(real).toMatchObject({ envs: [{ [ROLE_STAMP_VARIABLE]: JSON.stringify(STAMP) }, {}], prompt: expect.stringContaining(`card ${CARD_LINE} on feat/a-card`), logged: true, prepared: [path.join(root, 'locked')], said: [[expect.stringContaining('ERR_PNPM_OUTDATED_LOCKFILE')]] })
    })

    it('the real starter ports start the task and the session through the port they are given', () => {
      const root = scratch()
      const task = { branch: 'feat/a-card', card: { id: CARD, line: CARD_LINE } } as ShiftTask
      const portsOn = (programs: InMemoryPrograms): StarterPorts => realStarterPorts(claudeClient, root, { KEPT: 'yes' }, '', () => 'u', undefined, undefined, null, path.join(root, 'bus.db'), () => {}, undefined, undefined, programs)
      const programs = new InMemoryPrograms()
      const ports = portsOn(programs)
      expect(ports.fence?.policyOf).toBeTypeOf('function')
      ports.cut(task)
      expect(ports.spawnDetached({ command: 'true', args: [], cwd: root, env: {}, input: '', log: path.join(root, 'log-7.txt') })).toBe(2)
      expect(programs.calls).toMatchObject([
        { form: 'run', program: 'pnpm', args: ['--silent', 'task:start', 'feat/a-card', '--card', CARD_LINE], options: { cwd: root, env: { KEPT: 'yes', [WINDOW_VARIABLE]: '', [LOOP_PID_VARIABLE]: '', [EXIT_REQUEST_VARIABLE]: '' } } },
        { form: 'start', program: 'true', options: { cwd: root, detached: true } },
      ])
      expect(() => portsOn(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'the branch is taken' }))).cut(task)).toThrow(/^Command failed: pnpm --silent task:start .*\nthe branch is taken$/s)
    })
  })

  describe('the tree, report, admission, status and supervisor parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-trees-')
    const OTHER_CARD = 8
    const NO_CARD = 404
    const LATER = at(10)

    function written(file: string, text: string, ts: string = LATER): string {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, text)
      utimesSync(file, new Date(ts), new Date(ts))
      return file
    }

    it('the ladder names a tree that is there and no other, as the real one does', () => {
      const root = scratch()
      const env = { [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees') }
      const busPath = path.join(root, 'bus.db')
      const there = path.join(root, 'trees', `mc-${CARD}`)
      mkdirSync(there, { recursive: true })
      const treesOf = (tree: ReturnType<typeof handoffLadderSteps>['tree']): (string | null)[] => [CARD, OTHER_CARD].map(id => tree({ card: { id } } as ShiftTask))
      const real = treesOf(handoffLadderSteps(root, root, env, busPath).tree)
      expect(treesOf(fakeModule.ladderTreeOnFakeStore(existsSync, env, busPath))).toEqual(real)
      expect(real).toEqual([there, null])
    })

    it('the ladder writes the tasks file once into the handoff directory of the repository and refuses another one, as the real one does', () => {
      const root = scratch()
      const repo = path.join(root, 'repo')
      mkdirSync(repo)
      const readIfThere = (file: string): string | null => existsSync(file) ? readFileSync(file, 'utf8') : null
      const fake = fakeModule.ladderHandoffOnFakeStore({
        variable: HANDOFF_DIR_VARIABLE,
        dirOf: handoffDirOf,
        briefPathOf,
        tasksFilePathOf,
        tasksFileText,
        read: readIfThere,
        write: (file, text) => {
          mkdirSync(path.dirname(file), { recursive: true })
          writeFileSync(file, text)
        },
      })
      const card = { id: CARD, name: 'a-card' } as ShiftTask['card']
      const task = { card, touches: [] } as unknown as ShiftTask
      const written = (ladder: fakeModule.LadderHandoffOnFakeStore, named: NodeJS.ProcessEnv): unknown => {
        const home = path.join(root, 'home')
        const env = ladder.repoHandoffEnv(named, repo, home)
        const steps = ladder.repoLadderSteps(repo, env, path.join(root, 'bus.db'), home)
        const file = steps.tasksFile(task)
        const text = readIfThere(file)
        const again = steps.tasksFile(task)
        writeFileSync(file, 'another tasks file')
        const refused = answerOf(() => steps.tasksFile(task))
        rmSync(file)
        return { env, brief: steps.brief(task), file, text, again, refused }
      }
      for (const named of [{}, { [HANDOFF_DIR_VARIABLE]: path.join(root, 'named') }]) {
        const real = written({ repoHandoffEnv, repoLadderSteps }, named)
        expect(written(fake, named)).toEqual(real)
        expect(real).toMatchObject({ text: expect.stringContaining(`brief-${CARD}-a-card.md`), refused: { message: expect.stringContaining('holds another tasks file') } })
      }
    })

    const REPORTS: fakeModule.FakeLaunchReports = { reportPath, treeFile: readTreeFile }
    const START = { cardId: CARD, ts: at(5) }
    const BRIEF_REPORT = `report-${CARD}-brief.md`
    const savedIn = (dir: string): string => reportPath(dir, String(CARD))
    const startedIn = (worktree: string, base = HEAD): StartedCard => ({ session: 'no-such-session', worktree, branch: 'feat/card-7', base, pid: 1, pgid: 1, contour: 'cheap' })

    it('a report counts for the session that wrote it, as the real reader counts it', () => {
      const fakeSince = fakeModule.reportSinceOnFakeStore(REPORTS)
      const places: readonly [string, (dir: string) => unknown, string | null][] = [
        ['no report', () => null, null],
        ['a report of an earlier session', dir => written(savedIn(dir), 'old', NOW), null],
        ['a report of this session', dir => written(savedIn(dir), 'new'), 'new'],
        ['a brief alone', dir => written(path.join(dir, BRIEF_REPORT), 'brief'), null],
        ['an old report beside a new brief', dir => [written(savedIn(dir), 'old', NOW), written(path.join(dir, BRIEF_REPORT), 'brief')], 'old'],
      ]
      for (const [name, lay, answered] of places) {
        const dir = scratch()
        lay(dir)
        expect([reportSince(dir)(START), fakeSince(dir)(START)], name).toEqual([answered, answered])
      }
    })

    it('a report is collected from the tree, and a missing one is named, as the real collector does', () => {
      const fakeCollector = fakeModule.reportCollectorOnFakeStore({ ...REPORTS, collect: (worktree, saved) => collectReport(FAKE_LAUNCH, worktree, saved), missing: missingReportDetail, exitCode: recordedExitCode })
      const places: readonly [string, (tree: string, dir: string) => unknown, { detail: unknown, saved: string | null }][] = [
        ['a report in the tree', tree => written(treeReportPath(tree), 'the report'), { detail: null, saved: 'the report' }],
        ['nothing anywhere', () => null, { detail: expect.stringContaining('no exit code was recorded'), saved: null }],
        ['nothing but an exit code', (_tree, dir) => written(exitCodePath(dir, String(CARD)), '3\n'), { detail: expect.stringContaining('exited with code 3'), saved: null }],
        ['a report saved by this session', (_tree, dir) => written(savedIn(dir), 'saved'), { detail: null, saved: 'saved' }],
        ['a report saved before this session', (_tree, dir) => written(savedIn(dir), 'saved', NOW), { detail: expect.stringContaining('no report was written there'), saved: 'saved' }],
        ['an empty report beside a saved one', (tree, dir) => [written(treeReportPath(tree), ' '), written(savedIn(dir), 'saved')], { detail: expect.stringContaining('the file is empty'), saved: 'saved' }],
      ]
      const collectedBy = (collector: typeof reportCollector, lay: (tree: string, dir: string) => unknown): unknown => {
        const root = scratch()
        const [tree, dir] = [path.join(root, 'tree'), path.join(root, 'launch')]
        mkdirSync(tree)
        mkdirSync(dir)
        lay(tree, dir)
        const detail = collector(dir)(startedIn(tree), START)
        return { detail: detail?.replaceAll(root, '') ?? null, saved: readTreeFile(savedIn(dir))?.content ?? null, left: existsSync(treeReportPath(tree)) }
      }
      for (const [name, lay, answered] of places) {
        const real = collectedBy(reportCollector, lay)
        expect(collectedBy(fakeCollector, lay), name).toEqual(real)
        expect(real, name).toEqual({ ...answered, left: false })
      }
    })

    it('a handoff is built from the diff, the body and the report as the real one builds it', () => {
      const root = scratch()
      const tree = path.join(root, 'tree')
      const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
      mkdirSync(tree)
      git('init', '-q', '-b', 'main')
      written(path.join(tree, 'a.txt'), 'one\n')
      git('add', '.')
      git('commit', '-q', '-m', 'init')
      const base = git('rev-parse', 'HEAD').trim()
      written(path.join(tree, 'a.txt'), 'one\ntwo\n')
      const fakeBuilder = fakeModule.handoffBuilderOnFakeStore({
        ...REPORTS,
        built: builtHandoff,
        write: (file, text) => void written(file, text),
        changedPaths: gitChangedPaths,
        commitsAhead: (worktree, from) => processGit.read(worktree, ['rev-list', '--count', `${from}..HEAD`]),
        diff: (worktree, from) => processGit.read(worktree, ['diff', from]),
        lastSteps: (worktree, session) => measuredOr(claudeClient.measure({ session, cwd: worktree, env: process.env }).lastSteps, null),
      })
      const cleanTree = path.join(root, 'clean')
      git('worktree', 'add', '-q', '--detach', cleanTree)
      const cases: readonly [StartedCard, string | null, string | null, string][] = [
        [startedIn(cleanTree, base), 'what the session wrote', 'Make it.', `## edit map\n${NO_EDIT_MAP}\n`],
        [startedIn(tree, base), 'what the session wrote', 'Make it.', 'what the session wrote'],
        [startedIn(tree, base), null, null, 'a.txt'],
        [startedIn(path.join(root, 'no-tree')), null, 'Make it.', 'the tree diff cannot be read'],
      ]
      const builtBy = (builder: (dir: string) => ReturnType<typeof handoffBuilder>): (string | undefined)[] => cases.map(([card, saved, cardBody]) => {
        const dir = path.join(scratch(), 'launch')
        if (saved !== null)
          written(savedIn(dir), saved)
        builder(dir)(card, START, cardBody)
        return readTreeFile(savedIn(dir))?.content
      })
      const real = builtBy(dir => handoffBuilder(dir, claudeClient))
      expect(builtBy(fakeBuilder)).toEqual(real)
      expect(real).toEqual(cases.map(([, , , held]) => expect.stringContaining(held)))
    })

    it('the starter reads the part of a report its session wrote and puts the decisions of the card in the prompt, as the real one does', () => {
      const root = scratch()
      const header = '{{card}}'
      const parsed = readBodyCard(`#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`)
      if (parsed.kind !== 'card')
        throw new Error(parsed.reason)
      const shiftTask: ShiftTask = { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['src/a.ts'], body: 'Change a.', continue: 'stop' }
      const places = { worktree: '/trees/mc-7', report: '/reports/7.md', gate: { prepush: ['pnpm lint'] } } as unknown as Parameters<StarterPorts['prompt']>[1]
      const own = written(path.join(root, 'own.md'), 'what the session wrote')
      const built = written(path.join(root, 'built.md'), builtHandoff({ cardId: CARD, session: 's-7', report: 'what the session wrote', diff: 'a.txt', body: null, steps: null, owesEditMap: false }))
      const read = (ports: StarterPorts): { prompt: string, reports: (string | null)[] } => ({ prompt: ports.prompt(shiftTask, places), reports: [own, built, path.join(root, 'absent.md')].map(file => ports.readReport(file)) })
      const prompts = [['D-5: do it so'], []].map((decided) => {
        const real = read(realStarterPorts(claudeClient, root, {}, header, () => 'u', () => null, () => [], null, path.join(root, 'bus.db'), () => {}, undefined, () => decided))
        const fake = read(fakeModule.starterPortsOnFakeStore({ client: claudeClient, header: { text: header, render: renderPrompt, decided: of => withCardDecisions(of, decided) }, report: { treeFile: readTreeFile, written: sessionWrittenPart } }))
        expect(fake).toEqual(real)
        expect(real.reports).toEqual(['what the session wrote', sessionWrittenPart(readFileSync(built, 'utf8')), null])
        return real.prompt
      })
      expect(prompts).toEqual([expect.stringContaining('D-5: do it so'), expect.not.stringContaining(CARD_DECISIONS_HEADING)])
    })

    it('the starter carries the transcript of an ended session into the next tree once, as the real one does', () => {
      const session = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
      const [ended, next] = ['/trees/mc-7', '/trees/mc-8']
      const carriedBy = (portsOf: (home: string, env: NodeJS.ProcessEnv) => StarterPorts): unknown => {
        const home = scratch()
        const { carry } = portsOf(home, { CLAUDE_CONFIG_DIR: home })
        const absent = carry!(session, ended, next)
        written(transcriptFile(home, ended, session)!, 'the ended conversation\n')
        const answers = [absent, carry!(session, ended, next), carry!(session, ended, next)]
        return { answers, text: readTreeFile(transcriptFile(home, next, session)!)?.content ?? null }
      }
      const real = carriedBy((home, env) => realStarterPorts(claudeClient, home, env, '', () => 'u'))
      expect(carriedBy((_home, env) => fakeModule.starterPortsOnFakeStore({ client: claudeClient, carry: (...asked) => carryTranscript(env, ...asked) }))).toEqual(real)
      expect(real).toEqual({ answers: [false, true, false], text: 'the ended conversation\n' })
    })

    it('the admission in force is read from the bus as the real one reads it', () => {
      const file = path.join(scratch(), 'bus.db')
      const cards = [CARD, OTHER_CARD, NO_CARD]
      const fakeIn = fakeModule.admissionInOnFakeStore(Rejection, cardBusOnTheFake)
      const fakeAt = fakeModule.busAdmissionOnFakeStore(portAt, fakeIn)
      const admitted = (cardId: number, text: string, dedupeKey: string): BusEvent => event({ type: CARD_ADMITTED, dedupeKey, cardId, payload: { text, textSha: textSha(text), bodySha: textSha(text), admission: dedupeKey } })
      const atThePath = (): unknown[] => {
        const real = cards.map(card => busAdmission(file)(card))
        expect(cards.map(card => fakeAt(file)(card))).toEqual(real)
        return real
      }
      expect(atThePath()).toEqual([null, null, null])
      const db = openComposedBus(file)
      const steps = [admitted(CARD, 'first', 'admission-1'), admitted(CARD, 'second', 'admission-2'), event({ type: CARD_ADMITTED, dedupeKey: 'no body', cardId: OTHER_CARD, payload: { lane: 'lane-a' } })]
      const answers = steps.map((step) => {
        appendEvent(db, step)
        reduce(db, 'pending', busProjections())
        const real = cards.map(card => admissionIn(db, card))
        expect(cards.map(card => fakeIn(db, card))).toEqual(real)
        expect(atThePath()).toEqual(real)
        return real
      })
      db.close()
      expect(answers.at(-1)).toEqual([expect.objectContaining({ admission: 'admission-2' }), null, null])
    })

    it('a withdrawal of the legacy launches writes and says what the real one does', () => {
      const launch = (cardId: number): QueuedTask => ({ queue: 'launch', cardId, generation: `admission-${cardId}` })
      const withdrawnBy = (run: typeof runWithdrawLegacy): unknown => {
        const said: string[] = []
        vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
        const file = path.join(scratch(), 'bus.db')
        const db = openBus(file)
        for (const of of [launch(CARD), launch(OTHER_CARD), onPr('review', 9, 40)])
          queueModule.queueTask(db, NOW, of)
        for (let failure = 1; failure <= fakeModule.FAILURES_TO_STOP; failure += 1)
          leaseModule.failTask(db, CARDS, at(failure), leaseModule.leaseQueued(db, at(failure), keyOf(launch(OTHER_CARD)), ACTOR)!, { reason: 'fault', withdraw: false }, SILENT_MS)
        const codes = [run(file, () => new Date(LATER)), run(file, () => new Date(LATER))]
        const answer = { codes, said, events: storedEvents(db), tasks: db.prepare('SELECT task_key, state, lease_gen FROM tasks ORDER BY id').all() }
        db.close()
        return answer
      }
      const real = withdrawnBy(runWithdrawLegacy)
      expect(withdrawnBy(fakeModule.runWithdrawLegacyOnFakeStore({ open: FAKE_TASK_BUS.openBus, withdraw: (db, ts) => withdrawLegacyLaunchTasks(FAKE_LAUNCH.launches(db), ts), reason: LEGACY_REASON }))).toEqual(real)
      expect(real).toMatchObject({ codes: [0, 0], said: [expect.stringContaining('launch:7'), expect.stringContaining('launch:8'), expect.stringContaining('2 withdrawn'), expect.stringContaining('0 withdrawn')], tasks: [{ state: 'withdrawn' }, { state: 'withdrawn' }, { state: 'queued' }] })
    })
  })

  describe('the wiring the tests of root names group 11 build on the fake answers as the roots do', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-roots-')
    const benches = benchesClosedAfterEach()
    const START = { cardId: CARD, ts: at(5) }

    function written(file: string, text: string, ts: string = at(10)): string {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, text)
      utimesSync(file, new Date(ts), new Date(ts))
      return file
    }

    const REPORTS: fakeModule.FakeLaunchReports = { reportPath, treeFile: readTreeFile }
    const FAKE_RESULTS = fakeModule.sessionResultsOnFake({ ...REPORTS, refusal: continuationRefusal, commitsAhead: (worktree, base) => processGit.read(worktree, ['rev-list', '--count', `${base}..HEAD`]), changedPaths: gitChangedPaths, eddiesJournalPath, evidence: eddiesEvidence })
    const REAL_RESULTS: fakeModule.SessionResultsOnFake = { eddiesWarned, handoffWrittenSince, hasCommitsAhead, reportResultLine, reportWrittenSince }
    const HANDOFF = `#${CARD} a-card\nresult: handed off\n${HANDOFF_FIELDS.map(field => `${field.label}: ${field.id === 'queue' ? `#${CARD}` : `the ${field.id} of the card`}`).join('\n')}\nboundary: eddies warn\n`

    it('what a session left behind is read from its reports, its journal and its tree as the real readers read it', () => {
      const saved = (dir: string): string => reportPath(dir, String(CARD))
      const laid: readonly [string, (dir: string) => unknown, { report: boolean, handoff: boolean, line: string | null }][] = [
        ['nothing', () => null, { report: false, handoff: false, line: null }],
        ['a plain report', dir => written(saved(dir), 'result: done\nno PR\n'), { report: true, handoff: false, line: 'result: done' }],
        ['a report with no result', dir => written(saved(dir), 'no PR\n'), { report: true, handoff: false, line: null }],
        ['an old handoff', dir => written(saved(dir), HANDOFF, NOW), { report: false, handoff: false, line: null }],
        ['a handoff', dir => written(saved(dir), HANDOFF), { report: true, handoff: true, line: 'result: handed off' }],
        ['a brief alone', dir => written(path.join(dir, `report-${CARD}-brief.md`), 'result: brief'), { report: true, handoff: false, line: null }],
        ['an old handoff beside a new brief', dir => [written(saved(dir), HANDOFF, NOW), written(path.join(dir, `report-${CARD}-brief.md`), 'brief')], { report: true, handoff: false, line: 'result: handed off' }],
      ]
      const goneTree = (dir: string): StartedCard => ({ session: 's1', worktree: path.join(dir, 'gone'), branch: 'b', base: 'HEAD', pid: 1, pgid: 1, contour: 'cheap' })
      for (const [name, lay, answered] of laid) {
        const dir = scratch()
        lay(dir)
        const read = (results: fakeModule.SessionResultsOnFake): unknown => ({ report: results.reportWrittenSince(dir, START), handoff: results.handoffWrittenSince(dir)(goneTree(dir), START), line: results.reportResultLine(dir)(START) })
        expect([read(REAL_RESULTS), read(FAKE_RESULTS)], name).toEqual([answered, answered])
      }

      const tree = path.join(scratch(), 'tree')
      mkdirSync(tree)
      const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
      git('init', '-q')
      git('commit', '-q', '--allow-empty', '-m', 'base')
      const base = git('rev-parse', 'HEAD')
      const card: StartedCard = { session: 's1', worktree: tree, branch: 'b', base, pid: 1, pgid: 1, contour: 'cheap' }
      const readTree = (results: fakeModule.SessionResultsOnFake): boolean[] => [card, { ...card, session: 's2' }, { ...card, worktree: path.join(tree, 'gone') }].flatMap(each => [results.hasCommitsAhead(each), results.eddiesWarned(each)])
      const both = (): boolean[][] => [REAL_RESULTS, FAKE_RESULTS].map(readTree)
      expect(both()).toEqual(Array.from({ length: 2 }).fill([false, false, false, false, true, false]))
      const launchDir = scratch()
      written(saved(launchDir), HANDOFF)
      const handedOver = (): boolean[] => [REAL_RESULTS, FAKE_RESULTS].map(results => results.handoffWrittenSince(launchDir)(card, START))
      expect(handedOver(), 'a clean tree').toEqual([false, false])
      written(path.join(tree, '.changeset', 'a.md'), 'a note')
      written(treeReportPath(tree), 'the report')
      expect(handedOver(), 'only the report and a changeset').toEqual([false, false])
      written(path.join(tree, 'own.ts'), 'edited')
      expect(handedOver(), 'a changed file').toEqual([true, true])
      rmSync(path.join(tree, 'own.ts'))
      git('commit', '-q', '--allow-empty', '-m', 'work')
      expect(handedOver(), 'a commit ahead').toEqual([true, true])
      written(eddiesJournalPath(tree), `${JSON.stringify({ event: 'budget-warn', session_id: 's1' })}\n`)
      expect(both()).toEqual(Array.from({ length: 2 }).fill([true, true, true, false, true, false]))
    })

    const CARD_LINE = `#${CARD} a-card [implement/construct/M/ladder/auto] · depends — · blocks —`

    function shiftTaskOf(body: string): ShiftTask {
      const parsed = readBodyCard(CARD_LINE)
      if (parsed.kind !== 'card')
        throw new Error(parsed.reason)
      return { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['scripts/a.ts'], body, continue: 'stop' }
    }

    it('a continued session is handed the card text and the launch places are named as the real ones do', () => {
      const parked = parkingFileText({ card: CARD_LINE, branch: 'feat/a-card', touches: ['scripts/a.ts'], continue: 'auto', who: 'shift', body: 'Do the amended text.' })
      const tasks = [shiftTaskOf(`${CONTINUE_PROMPT} and go on`), shiftTaskOf('Do the card.')]
      const bodies: readonly ((id: number) => string | null)[] = [() => parked, () => null, () => 'not a card file']
      const continued = bodies.map(bodyOf => tasks.map(each => continuedOnCardText(each, bodyOf)))
      expect(bodies.map(bodyOf => tasks.map(fakeModule.continuedOnCardTextOnFake({ continuePrompt: CONTINUE_PROMPT, parse: parseParkingFile }, bodyOf)))).toEqual(continued)
      expect(fakeModule.FAKE_CARD_TEXT_HEADING).toBe(CARD_TEXT_HEADING)
      expect(continued[0]!.map(each => each.body.includes(`${CARD_TEXT_HEADING}\n\nDo the amended text.`))).toEqual([true, false])

      const fakePlaces = fakeModule.launchPlacesOnFake({ launchDirOf, machineBusPath, treePr: repo => publishedTreePr(repo, null) })
      const asked: readonly [string, string, string?][] = [['/home/x', '/repo'], ['/home/x', '/repo', '/home/x/.construct/o--r/bus.db']]
      expect(asked.map(each => fakePlaces(...each))).toEqual(asked.map(([home, repo, busPath]) => launchPlaces(home, repo, busPath, null)))
    })

    it('the ladder steps of a card and their bodies are those of the real ladder', () => {
      const root = scratch()
      const [handoff, repo, busPath] = [path.join(root, 'handoff'), path.join(root, 'repo'), path.join(root, 'bus.db')]
      const env = { [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees') }
      openBus(busPath).close()
      const fakeSteps = fakeModule.handoffLadderStepsOnFakeStore({ briefPathOf, tasksFilePathOf, tasksFileText, read: file => readTreeFile(file)?.content ?? null, write: (file, text) => void written(file, text), ghostLinesText: FAKE_CONTRACT.ghostLinesText, exists: existsSync, step: ladderStep, briefBody, reviewBody, reviewOf })(handoff, repo, env, busPath)
      const realSteps = handoffLadderSteps(handoff, repo, env, busPath)
      const shiftTask = shiftTaskOf('Do the card.')
      const read = (steps: LadderSteps): unknown => ({ step: steps.stepOf(shiftTask), tree: steps.tree(shiftTask), brief: steps.brief(shiftTask), bodies: (['brief', 'review'] as const).map(step => steps.body(shiftTask, step as Parameters<LadderSteps['body']>[1], claudeClient)) })
      const both = (): unknown => {
        const real = read(realSteps)
        expect(read(fakeSteps)).toEqual(real)
        return (real as { step: unknown }).step
      }
      const before = both()
      const brief = `/implement ${CARD} a-card\nthe approved body\n`
      written(briefPathOf(handoff, shiftTask.card), brief)
      const drafted = both()
      recordGhostLine(ghostJournalAt(busPath, FAKE_CONTRACT, FAKE_CONTRACT.ghostLinesText), 'test', { event: 'approval', by: 'morse', card: CARD, sha256: approvalSha256(canonicalImplementText(brief)!) })
      const approved = both()
      expect(before).not.toEqual(approved)
      expect(drafted).not.toEqual(approved)
    })

    it('the launch run wraps the starter for taking and its builder hands the node the parts the real one does', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const taken = { start: () => null, continueFrom: () => null } as unknown as ShiftCardStarter
      const run = { busPath: path.join(scratch(), 'bus.db'), client: claudeClient, session: 'w1', pause: async () => {}, isolation: (() => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })) as LaunchNodeParts['isolation'], launchDir: '/launch' }
      expect(fakeModule.shiftLaunchRunOnFake(taken, run)).toEqual(shiftLaunchRun(taken, run as Parameters<typeof shiftLaunchRun>[1]))
      const fakeTaking = fakeModule.takingPartsOnFake(SessionTaking)
      const wrappedBy = (parts: typeof fakeTaking, asked: fakeModule.FakeTakingRun): unknown => {
        const { starter, continuer } = parts(asked, () => null)
        return { wrapped: starter instanceof SessionTaking, one: starter === (continuer as unknown), own: starter === asked.starter, continued: continuer === undefined }
      }
      const runs: readonly fakeModule.FakeTakingRun[] = [{ starter: taken }, { starter: taken, continuer: taken }, { starter: taken, continuer: taken, taking: taken }]
      const wrapped = runs.map(each => wrappedBy(takingParts as typeof fakeTaking, each))
      expect(runs.map(each => wrappedBy(fakeTaking, each))).toEqual(wrapped)
      expect(wrapped).toEqual([{ wrapped: false, one: false, own: true, continued: true }, { wrapped: false, one: true, own: true, continued: false }, { wrapped: true, one: true, own: false, continued: false }])

      const over = { silentMs: SILENT_MS, env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), thermal: fixedThermal('nominal') }
      const startedThrough = async (build: (shift: ShiftCardStarter, machine: MachineSessions) => { builder: { built: () => unknown }, turn: (db: DatabaseSync, pause: () => Promise<void>, signal: AbortSignal) => Promise<unknown> }): Promise<unknown> => {
        const bench = mergeBench()
        benches.push(bench)
        const cards: number[] = []
        const shift = { start: ({ cardId }: { cardId: number }) => {
          cards.push(cardId)
          return { kind: 'started', card: { session: `s-${cardId}`, worktree: `/trees/mc-${cardId}`, branch: `feat/card-${cardId}`, base: HEAD, pid: 4242, pgid: 4242 } }
        }, stop: () => {} } as unknown as ShiftCardStarter
        appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` } }))
        reduce(bench.db, 'pending', busProjections())
        const { builder, turn } = build(shift, new MachineSessions(scratch(), () => false, 16))
        const before = builder.built()
        const controller = new AbortController()
        const node = await turn(bench.db, async () => controller.abort(), controller.signal)
        return { cards, before, built: builder.built() === node, types: events(bench.db, { legacy: EITHER_JOURNAL }).map(row => [row.type, row.actor]) }
      }
      const real = await startedThrough((shift, machine) => {
        const builder = launchNodeBuilder(shiftLaunchRun(shift, run as Parameters<typeof shiftLaunchRun>[1]), { ...over, machine })
        return { builder, turn: async (db, pause, signal) => {
          const node = builder.build(db, 'live', nodeRepositoryOf(db))
          await node.run({ pause, signal, supply: nodeSupply() })
          return node
        } }
      })
      const fakeBuilderOf = fakeModule.launchNodeBuilderOnFakeStore({ wiring: { rejection: Rejection, bus: FAKE_LAUNCH, duty: LaunchDuty, declared: LAUNCH_NODE }, taking: SessionTaking, silentMs: SILENT_MS, partsOf: () => ({}) })
      expect(await startedThrough((shift, machine) => {
        const builder = fakeBuilderOf(fakeModule.shiftLaunchRunOnFake(shift, run), { ...over, machine })
        return { builder, turn: async (db, pause, signal) => {
          const node = builder.build(db, 'live')
          await node.run({ pause, signal, supply: fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests) })
          return node
        } }
      })).toEqual(real)
      expect(real).toMatchObject({ cards: [CARD], before: undefined, built: true })
    })

    it.each([
      ['with D-1251 in force on the bus it goes to the window under its number', [1251], QUESTION_AGENT, 'D-1251'],
      ['without the decision it stays with the owner', [], QUESTION_OWNER, undefined],
    ] as [string, number[], string, string | undefined][])('the builder of the root hands the node the standing decisions, so a session asks to join a pack to the suite: %s', async (_, decisions, reason, decision) => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const bench = mergeBench()
      benches.push(bench)
      const [suite, pack, edits, modules] = ['contract/bus-adapter-suite.json', 'scripts/tests/mutations/bus-9001.test.ts', 'scripts/tests/mutations/bus-9001.json', 'contract/module-files.json'] as const
      const worktree = scratch()
      const inTree = { [suite]: '[]\n', [pack]: 'export {}\n', [edits]: '[{"file":"scripts/core/db.ts"}]', [modules]: '{"bus":["scripts/core/db.ts"]}' }
      Object.entries(inTree).forEach(([file, text]) => written(path.join(worktree, file), text))
      const ts = bench.clock.now().toISOString()
      for (const id of decisions)
        appendEvent(bench.db, event({ ts, type: DECISION_RECORDED, actor: 'owner', dedupeKey: `${DECISION_RECORDED}:${id}`, cardId: null, payload: { source: 'owner', decision_id: id, text: 'a pack of the bus joins the suite', scope: [] } }))
      appendEvent(bench.db, event({ ts, type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` } }))
      reduce(bench.db, 'pending', busProjections())
      const starter: CardStarter = { start: () => ({ kind: 'started', card: { session: 's-1', worktree, branch: 'feat/a-card', base: HEAD, pid: 4242, pgid: 4242 } }), stop: () => {} }
      const report = questionBlock('may the pack join the suite?', { kind: 'owner-kept-decision', paths: [suite, pack, edits] })
      const { build } = launchNodeBuilder({ busPath: path.join(scratch(), 'bus.db'), client: claudeClient, session: 'w1', pause: async () => {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), launchDir: scratch(), starter }, { silentMs: SILENT_MS, clock: bench.clock.now, env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => false, handedOff: () => true, reportOf: () => report, lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), thermal: fixedThermal('nominal'), machine: new MachineSessions(scratch(), () => false, 16) })
      const node = build(bench.db, 'live', nodeRepositoryOf(bench.db))
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
      reduce(bench.db, 'pending', busProjections())
      node.stopOverdue()
      expect(eventsOf(bench.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason })])
      expect(eventsOf(bench.db, OWNER_WAIT_OPENED).map(wait => wait.decision)).toEqual([decision])
    })
  })
}
