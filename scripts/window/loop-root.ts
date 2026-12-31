import type { ClientAdapter, Invocation, Refusal } from '../ports/client/contract.js'
import type { TurnClient } from '../ports/client/index.js'
import type { StopTurn } from './turn.js'
import type { WatchDeps } from './watch.js'
import { mkdirSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { defaultBusPath, repositoryRoot } from '../core/layout/bus-path.js'
import { messageOf } from '../core/layout/errors.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { windowPresenceAt, windowPresenceReadAt, windowRolesAt } from '../core/repositories/window-presence-repository.js'
import { windowTurnAt } from '../core/repositories/window-watch-repository.js'
import { statusOfFile } from '../core/session/handoff-status.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { OsProcessTable } from '../ports/process-table.js'
import { EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE } from '../ports/session.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { ROLE_BUS, WINDOW_SESSION_BUS } from '../supervisor/composition.js'
import { coreVersionIn, LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE, realExitReadings, UNKNOWN } from './eddies-measure.js'
import { windowTreeHomes } from './exit.js'
import { compoundCommandRefusal, CTRL_C_COUNT_FILE_VARIABLE, doubleCtrlCWatcher, doubleCtrlCWindowOf, endOnHangup, exitRequestFile, LOOP_BEAT_MS, loopInstance, mikoHandoff, mtimeOf, once, PREFIX, pressCountedIn, readerOf, repositoryContinuePrompt, runMikoLoop, runSession, runTabSession, sessionAndPauseSharingCtrlCs, TAB_WORD, takeExitRequest, windowCommandIn, windowCommandsIn, windowRoleStamp, windowTurnsIn } from './loop.js'
import { windowEndObserver } from './role-end.js'
import { misaddressedPromptRefusal } from './tab.js'
import { TurnSessionNote } from './turn-session.js'
import { moveAfterTurn, ownCardOn } from './turn-watch.js'
import { coreTextIn, machineTurnParts, roleTextsHere, runTurn, TURN_LIMIT_MS, turnEnv, turnInvocation, TurnLoop, turnRecorder, windowServer } from './turn.js'
import { productionDeps, windowActedSince } from './watch-root.js'
import { isWatchRefusal, openOnceStore, pendingWake, stuckAlready } from './watch.js'
import { handoffReader, streamsFolderOutside, unlinkedTextUnder, windowFence } from './window-fence.js'
import { busActivitySince } from './window-heartbeat.js'
import { requestActor, signerOfTheLoop } from './window-requests.js'

const TURN_STREAM = 'miko-turn.jsonl'
const TURN_ERRORS = 'miko-turn.err'
const FENCE_OUTLIVES_THE_TURN_MS = 60_000

const say = (line: string): void => console.error(line)

function claimedLoop(beforeTheEnd: () => void = () => {}): () => void {
  const instance = loopInstance(windowPresenceAt(WINDOW_SESSION_BUS), defaultBusPath(), process.pid, () => new Date(), say)
  const refused = instance.claim()
  if (refused !== null) {
    say(refused)
    process.exit(1)
  }
  const beating = setInterval(instance.beat, LOOP_BEAT_MS)
  beating.unref()
  const ended = once(() => {
    beforeTheEnd()
    clearInterval(beating)
    instance.end()
    windowEndObserver({ open: windowRolesAt(ROLE_BUS), busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => say(`${PREFIX}${line}`) })('close')
  })
  endOnHangup(ended, code => process.exit(code))
  return ended
}

class TurnSessions {
  private current: string | null = null
  private readonly byId = new Map<string | null, WatchDeps>()

  constructor(private readonly turns: TurnClient, private readonly checkout: string, private readonly handoffDir: string, private readonly bus: string, private readonly env: () => NodeJS.ProcessEnv) {}

  started(session: string): void {
    this.current = session
    this.depsOf(session)
  }

  ownerOf(session: string | null): Pick<ClientAdapter, 'ownSession' | 'projectRoot' | 'isHeadless' | 'measure'> {
    return { ownSession: () => session, projectRoot: () => this.checkout, isHeadless: () => false, measure: place => this.turns.adapter.measure(place) }
  }

  watch(): WatchDeps {
    return {
      ...this.depsOf(null),
      ownRequest: request => this.named().some(session => this.depsOf(session).ownRequest(request)),
      woken: wake => this.depsOf(this.current).woken?.(wake),
      beat: () => this.depsOf(this.current).beat(),
    }
  }

  actedSince(mark: number): boolean {
    return windowActedSince(this.bus, new Set(this.named().map(session => requestActor(WINDOW_SESSION_BUS, this.ownerOf(session), {}))), mark)
  }

  private named(): string[] {
    return [signerOfTheLoop(process.pid), ...[...this.byId.keys()].filter(session => session !== null)]
  }

  private depsOf(session: string | null): WatchDeps {
    const known = this.byId.get(session)
    if (known !== undefined)
      return known
    const deps = productionDeps(this.handoffDir, this.bus, this.ownerOf(session), this.env())
    this.byId.set(session, deps)
    return deps
  }
}

function invocationOrRefusal(build: () => Invocation): Invocation | Refusal {
  try {
    return build()
  }
  catch (error) {
    return { kind: 'refused', reason: messageOf(error) }
  }
}

function orEnded<T>(ended: () => void, open: () => T): T {
  try {
    return open()
  }
  catch (error) {
    ended()
    throw error
  }
}

async function runTurnWindow(turns: TurnClient): Promise<number> {
  const checkout = repositoryRoot(process.cwd()) ?? process.cwd()
  const bus = defaultBusPath()
  const handoffDir = defaultHandoffDir()
  mkdirSync(handoffDir, { recursive: true })
  const handoff = mikoHandoff(handoffDir)
  const request = exitRequestFile(handoffDir, process.pid)
  const roleText = (): string => JSON.stringify(windowRoleStamp())
  const loadedCore = (): string | undefined => {
    const version = coreVersionIn(checkout)
    return version === UNKNOWN ? undefined : String(version)
  }
  const marks = (): NodeJS.ProcessEnv => ({ [LOOP_PID_VARIABLE]: String(process.pid), [WINDOW_VARIABLE]: WINDOW_MARK, [EXIT_REQUEST_VARIABLE]: request, [LOADED_CORE_VARIABLE]: loadedCore(), [LOADED_ROLE_VARIABLE]: roleText() })
  const windowEnv = (): NodeJS.ProcessEnv => ({ ...process.env, ...marks() })
  const sessions = new TurnSessions(turns, checkout, handoffDir, bus, windowEnv)
  const note = new TurnSessionNote(handoffDir, { client: turns.adapter.id, checkout }, line => say(`${PREFIX}${line}`))
  const watch = sessions.watch()
  const running: { stop: StopTurn | null } = { stop: null }
  let streams: string | null = null
  const ended = claimedLoop(() => {
    running.stop?.('fault')
    if (streams !== null)
      rmSync(streams, { recursive: true, force: true })
  })
  const ctrlC = doubleCtrlCWatcher(Date.now, doubleCtrlCWindowOf(process.env))
  const press = pressCountedIn(process.env[CTRL_C_COUNT_FILE_VARIABLE], ctrlC)
  process.on('SIGINT', () => {
    press()
    running.stop?.('ctrl-c')
  })
  const typed: string[] = []
  const terminal = createInterface({ input: process.stdin })
  terminal.on('line', line => line.trim() !== '' && typed.push(line.trim()))
  const store = orEnded(ended, () => openOnceStore(handoffDir, watch, Date.now))
  const knownStuck = stuckAlready(watch)
  const places = { checkout, handoffDir, busPath: bus, cardTrees: windowTreeHomes(process.env, bus, WINDOW_SESSION_BUS.busWorktreeHome) }
  const streamsFolder = orEnded(ended, () => streamsFolderOutside(places))
  streams = streamsFolder
  const written = handoffReader(handoff)
  const fence = windowFence(places, { limitMs: TURN_LIMIT_MS + FENCE_OUTLIVES_THE_TURN_MS })
  const parts = machineTurnParts(turns)
  say(store.openedLine())
  try {
    return await new TurnLoop({
      status: written.status,
      handoffMtime: written.mtime,
      handoffText: written.text,
      handoffFile: handoff,
      commands: windowCommandsIn(checkout),
      coreText: () => coreTextIn(checkout),
      roleText,
      roles: () => roleTextsHere(turns.adapter, unlinkedTextUnder(checkout)),
      resumes: turns.resumes,
      subagents: turns.subagents,
      misaddressed: line => misaddressedPromptRefusal(line, windowEnv(), checkout),
      recordTurn: turnRecorder(turns, checkout, () => new Date(), say),
      readings: session => realExitReadings(sessions.ownerOf(session), windowEnv(), os.homedir(), checkout, bus, (busPath, startedAt) => busActivitySince(windowPresenceReadAt(WINDOW_SESSION_BUS), busPath, startedAt)),
      nextMove: () => moveAfterTurn(() => ownCardOn(windowTurnAt(WINDOW_SESSION_BUS), bus)),
      busMark: watch.lastBusId,
      actedSince: mark => sessions.actedSince(mark),
      wake: unsettled => pendingWake(store, watch, knownStuck, Date.now, undefined, unsettled),
      beat: () => {
        try {
          watch.beat()
        }
        catch (error) {
          say(`${PREFIX}the heartbeat of the window was not written: ${messageOf(error)}`)
        }
      },
      ownerLines: () => typed.splice(0),
      exitAsked: () => takeExitRequest(request),
      turn: async ({ session, prompt }, named) => {
        const invocation = invocationOrRefusal(() => turnInvocation(turns, { session, cwd: checkout, prompt, server: windowServer(note.envOf(windowEnv())) }, fence))
        if ('kind' in invocation)
          return invocation
        note.hold(session)
        const start = { invocation, cwd: checkout, env: turnEnv(turns, process.env, invocation, marks()), stream: path.join(streamsFolder, TURN_STREAM), errors: path.join(streamsFolder, TURN_ERRORS), limitMs: TURN_LIMIT_MS }
        return runTurn(start, parts, async (started) => {
          sessions.started(started)
          note.hold(started)
          await named(started)
        }, (stop) => {
          running.stop = stop
        })
      },
      doubleCtrlC: ctrlC.seen,
      now: () => new Date(),
      say,
      ended,
    }).run()
  }
  finally {
    terminal.close()
    store.close()
    note.hold(null)
    rmSync(request, { force: true })
  }
}

async function turnWindow(turns: TurnClient): Promise<number> {
  try {
    return await runTurnWindow(turns)
  }
  catch (error) {
    if (!isWatchRefusal(error))
      throw error
    say(error.message)
    return 1
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = claudeAdapterWith({ shiftSettings, settingsFlag })
  const window = windowCommandIn(client, process.cwd())
  if ('kind' in window) {
    const turns = process.argv[2] === TAB_WORD ? window : windowTurnsIn(client, process.cwd())
    if ('kind' in turns) {
      say(`${PREFIX}${turns.reason}`)
      process.exit(1)
    }
    process.exit(await turnWindow(turns))
  }
  const command = window.command(process.env)
  if (process.argv[2] === TAB_WORD) {
    process.on('SIGINT', () => {})
    process.exit(runTabSession(command, process.argv.slice(3), process.env))
  }
  const refusal = compoundCommandRefusal(command, window.variable)
  if (refusal !== null) {
    say(refusal)
    process.exit(1)
  }
  const ended = claimedLoop()
  const ctrlC = doubleCtrlCWatcher(Date.now, doubleCtrlCWindowOf(process.env))
  process.on('SIGINT', pressCountedIn(process.env[CTRL_C_COUNT_FILE_VARIABLE], ctrlC))
  const handoffDir = defaultHandoffDir()
  mkdirSync(handoffDir, { recursive: true })
  const handoff = mikoHandoff(handoffDir)
  const request = exitRequestFile(handoffDir, process.pid)
  const readTable = readerOf(new OsProcessTable())
  try {
    process.exitCode = await runMikoLoop({
      status: () => statusOfFile(handoff),
      handoffMtime: () => mtimeOf(handoff),
      ...sessionAndPauseSharingCtrlCs(ctrlC, prompt => runSession(command, prompt, request, process.env, readTable)),
      doubleCtrlC: ctrlC.seen,
      err: line => console.error(line),
      ended,
      continuePrompt: repositoryContinuePrompt(process.cwd(), handoff),
    })
  }
  finally {
    rmSync(request, { force: true })
  }
}
