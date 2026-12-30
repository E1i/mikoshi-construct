import type { ClientRecord } from '../../src/client-record.js'
import type { OpenWindowPresence, WindowPresenceRepository } from '../core/repositories/window-presence-repository.js'
import type { Status } from '../core/session/handoff-status.js'
import type { Programs } from '../ports/child-process.js'
import type { ClientAdapter, Refusal, Role, RoleStamp, WindowCommand } from '../ports/client/contract.js'
import type { ClientConfig } from '../ports/client/index.js'
import type { ProcessTable } from '../ports/process-table.js'
import type { WindowMode } from '../ports/session.js'
import type { ProcessRow } from './exit.js'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { CLIENT_ROLES, clientIdFor, clientModelOf } from '../../src/client-record.js'
import { MANIFEST_FILE, readManifest } from '../../src/manifest.js'
import { HANDOFF_WRITE_COMMAND, MIKO_COMMAND, MIKO_EXIT_COMMAND, MIKO_WATCH_COMMAND } from '../core/command-registry/owner-commands.js'
import { PROCESS_ENDED, PROCESS_HEARTBEAT, PROCESS_REFUSED } from '../core/events/events.js'
import { isOwnerCheckout } from '../core/layout/bus-path.js'
import { modelAskOf } from '../policy/model-policy.js'
import { roleStampOf } from '../policy/role-contract.js'
import { processPrograms, unlessRefused } from '../ports/child-process.js'
import { ClientPort, describedClientsOf } from '../ports/client/index.js'
import { thisSystem } from '../ports/process/index.js'
import { factoryText } from '../ports/repository-text.js'
import { EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE } from '../ports/session.js'
import { recordProcessHeartbeatOn } from '../supervisor/heartbeat.js'
import { beatsLive, SILENT_MS } from '../supervisor/liveness-sites.js'
import { coreVersionIn, LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE, UNKNOWN } from './eddies-measure.js'
import { ancestors, chainRowsOf, exitRootOf } from './exit.js'
import { LOOP_PROCESS } from './window-heartbeat.js'

export const PREFIX = '[miko] '
export const HANDOFF_VARIABLE = 'CONSTRUCT_HANDOFF'

const CLIENT_RECORD_TEXTS: readonly string[] = ['id', 'model']
const CLIENT_RECORD_ROLES = 'roles'

function fieldsOf(value: unknown, name: string): [string, unknown][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${name} is not an object`)
  return Object.entries(value)
}

function assertNamedTexts(fields: readonly [string, unknown][], known: readonly string[], name: string): void {
  for (const [field, value] of fields) {
    if (!known.includes(field))
      throw new Error(`${name}.${field} is not a field of the record; known: ${known.join(', ')}`)
    if (typeof value !== 'string' || value.trim() === '')
      throw new Error(`${name}.${field} is not a non-empty text`)
  }
}

function assertClientBranch(branch: unknown): void {
  const fields = fieldsOf(branch, 'client')
  assertNamedTexts(fields.filter(([field]) => field !== CLIENT_RECORD_ROLES), CLIENT_RECORD_TEXTS, 'client')
  for (const [, roles] of fields.filter(([field]) => field === CLIENT_RECORD_ROLES))
    assertNamedTexts(fieldsOf(roles, 'client.roles'), CLIENT_ROLES, 'client.roles')
}

function clientRecordIn(root: string): ClientRecord | undefined {
  const manifest = readManifest(root)
  if (manifest === null)
    return undefined
  const written = JSON.parse(readFileSync(path.join(root, MANIFEST_FILE), 'utf8')) as { client?: unknown }
  if (written.client !== undefined)
    assertClientBranch(written.client)
  return manifest.client
}

export function clientConfigIn(root: string, role: Role): ClientConfig {
  const record = clientRecordIn(root)
  const recordedRole = CLIENT_ROLES.find(clientRole => clientRole === role)
  return { id: recordedRole === undefined ? record?.id ?? null : clientIdFor(record, recordedRole), model: clientModelOf(record) }
}

export function clientPortOf(client: ClientAdapter): ClientPort {
  return new ClientPort(client, clientConfigIn, undefined, describedClientsOf)
}

export function windowCommandIn(client: ClientAdapter, root: string): WindowCommand | Refusal {
  return clientPortOf(client).windowCommandIn(root, window => window.modelFor(modelAskOf('window', window.recordedModel)))
}

export function defaultWindowOf(client: ClientAdapter): WindowCommand {
  return clientPortOf(client).defaultWindowCommand()
}
export const MIKO_HANDOFF_NAME = 'miko.md'
export interface WindowCommands {
  write: string
  watch: string
  exit: string
}

export const OWNER_COMMANDS: WindowCommands = { write: HANDOFF_WRITE_COMMAND, watch: `${MIKO_WATCH_COMMAND} --once`, exit: MIKO_EXIT_COMMAND }
export const PACKAGE_COMMANDS: WindowCommands = { write: 'miko handoff write', watch: 'miko watch --once', exit: 'miko exit' }

export function continuePrompt(handoff: string, commands: WindowCommands): string {
  return `прочитай ${handoff}; если последняя строка STATUS: в нём — CONTINUE, продолжай с его следующей задачи, не спрашивая владельца; если OWNER — задай вопрос владельцу в окне и жди ответа в этой же сессии, после ответа ${commands.write} со STATUS: CONTINUE, без ${commands.exit}; событие жди через ${commands.watch} в этой же сессии, следующую карточку бери в этой же сессии, ${commands.write} на каждой границе — страховка, без ${commands.exit}; ${commands.exit} — только при контексте или тратах сессии не ниже порога предупреждения Eddies, при версии window-core на main выше загруженной или STATUS: DONE`
}

export const CONTINUE_PROMPT = continuePrompt(`~/.construct/handoff/${MIKO_HANDOFF_NAME}`, OWNER_COMMANDS)

export function repositoryContinuePrompt(dir: string, handoff: string): string {
  return isOwnerCheckout(dir) ? CONTINUE_PROMPT : continuePrompt(handoff, PACKAGE_COMMANDS)
}

export const PAUSE_MS = 3000
export const DOUBLE_CTRL_C_WINDOW_MS = 1500
export const DOUBLE_CTRL_C_WINDOW_VARIABLE = 'MIKO_DOUBLE_CTRL_C_MS'
export const CTRL_C_COUNT_FILE_VARIABLE = 'MIKO_CTRL_C_COUNT_FILE'
export const EXIT_REQUEST_PREFIX = 'miko-exit'
export const EXIT_POLL_MS = 200
export const LOOP_BEAT_MS = 5 * 60_000
export const TAB_WORD = '--tab'
export const TAB_MODE: WindowMode = 'tab'

export type { Status }

const SHELL_COULD_NOT_RUN_THE_COMMAND = new Set([126, 127])

export interface SessionEnd {
  code: number | null
  signal: string | null
}

export type PauseEnd = 'elapsed' | 'ctrl-c' | 'double-ctrl-c'

const DOUBLE_CTRL_C_LINE = `${PREFIX}double Ctrl+C during the session: no next session`

export interface MikoLoopDeps {
  status: () => Status | null | undefined
  handoffMtime: () => number | undefined
  session: (prompt: string | undefined) => Promise<SessionEnd>
  pause: (ms: number) => Promise<PauseEnd>
  doubleCtrlC: () => boolean
  err: (line: string) => void
  ended: () => void
  continuePrompt?: string
}

export function mikoHandoff(handoffDir: string): string {
  return path.join(handoffDir, MIKO_HANDOFF_NAME)
}

export function exitRequestFile(handoffDir: string, loopPid: number): string {
  return path.join(handoffDir, `${EXIT_REQUEST_PREFIX}.${loopPid}.request`)
}

export function takeExitRequest(request: string): boolean {
  if (!existsSync(request))
    return false
  rmSync(request, { force: true })
  return true
}

export function requesterOf(request: string): number | undefined {
  try {
    const pid = Number(readFileSync(request, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : undefined
  }
  catch {
    return undefined
  }
}

export function requestEndsSession(table: ProcessRow[] | null, requester: number | undefined, sessionPid: number | undefined): boolean {
  if (table === null || requester === undefined || sessionPid === undefined)
    return true
  return requester === sessionPid || ancestors(table, requester).some(row => row.pid === sessionPid)
}

export type ReadTable = () => ProcessRow[] | null

export function readerOf(table: ProcessTable): ReadTable {
  return () => {
    try {
      return chainRowsOf(table)
    }
    catch {
      return null
    }
  }
}

export interface LiveLoop {
  process: string
  lastBeat: string
}

export function loopProcess(pid: number): string {
  return `${LOOP_PROCESS}${pid}`
}

function loopActor(pid: number): string {
  return `worker:miko:${pid}`
}

export type LoopPresence = Pick<WindowPresenceRepository, 'append' | 'recordBeat' | 'inTransaction' | 'loopBeats'>

export function liveLoop(presence: Pick<LoopPresence, 'loopBeats'>, pid: number, nowMs: number): LiveLoop | null {
  const own = loopProcess(pid)
  const live = presence.loopBeats().find(beat => beat.name !== own && beatsLive(beat.ts, nowMs))
  return live === undefined ? null : { process: live.name, lastBeat: live.ts }
}

export function claimLoop(presence: LoopPresence, pid: number, now: Date): string | null {
  const ts = now.toISOString()
  const own = loopProcess(pid)
  return presence.inTransaction(() => {
    const live = liveLoop(presence, pid, now.getTime())
    if (live === null) {
      recordProcessHeartbeatOn(presence, ts, own)
      return null
    }
    presence.append({ ts, type: PROCESS_REFUSED, actor: loopActor(pid), cardId: null, pr: null, head: null, dedupeKey: `${PROCESS_REFUSED}:${own}:${ts}`, payload: { process: own, live: live.process, last_beat: live.lastBeat }, legacy: false })
    return `${PREFIX}another ${MIKO_COMMAND} loop is alive as ${live.process} (last heartbeat ${live.lastBeat}, within ${SILENT_MS / 60_000} min): ${PROCESS_REFUSED}, this one starts no session`
  })
}

export function recordLoopEnded(presence: Pick<LoopPresence, 'append'>, pid: number, now: Date): void {
  const ts = now.toISOString()
  const own = loopProcess(pid)
  presence.append({ ts, type: PROCESS_ENDED, actor: loopActor(pid), cardId: null, pr: null, head: null, dedupeKey: `${PROCESS_ENDED}:${own}:${ts}`, payload: { process: own }, legacy: false })
}

export interface LoopInstance {
  claim: () => string | null
  beat: () => void
  end: () => void
}

export function loopInstance(open: OpenWindowPresence, busPath: string, pid: number, now: () => Date, err: (line: string) => void): LoopInstance {
  const onBus = (what: string, work: (presence: LoopPresence) => void): void => {
    try {
      const presence = open(busPath)
      try {
        work(presence)
      }
      finally {
        presence.close()
      }
    }
    catch (error) {
      err(`${PREFIX}${what} not written to ${busPath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return {
    claim: () => {
      let refusal: string | null = null
      onBus('the start heartbeat', (presence) => {
        refusal = claimLoop(presence, pid, now())
      })
      return refusal
    },
    beat: () => onBus(PROCESS_HEARTBEAT, presence => recordProcessHeartbeatOn(presence, now().toISOString(), loopProcess(pid))),
    end: () => onBus(PROCESS_ENDED, presence => recordLoopEnded(presence, pid, now())),
  }
}

const SHELL_SYNTAX = /[;&|()<>`\n]/

export function sessionScript(command: string): string {
  return SHELL_SYNTAX.test(command) ? `${command} "$@"` : `exec env ${command} "$@"`
}

export function compoundCommandRefusal(command: string, variable: string): string | null {
  return SHELL_SYNTAX.test(command) ? `${PREFIX}${variable} contains shell syntax (${command}): an exit request could not end the claude it starts; name one command` : null
}

export function claudeArgv(command: string, prompt: string | undefined): string[] {
  return ['-c', sessionScript(command), 'miko', ...(prompt === undefined ? [] : [prompt])]
}

export function doubleCtrlCWindowOf(env: NodeJS.ProcessEnv): number {
  const ms = Number(env[DOUBLE_CTRL_C_WINDOW_VARIABLE])
  return Number.isInteger(ms) && ms > 0 ? ms : DOUBLE_CTRL_C_WINDOW_MS
}

export function doubleCtrlCWatcher(now: () => number, windowMs: number = DOUBLE_CTRL_C_WINDOW_MS): { press: () => void, seen: () => boolean, presses: () => number } {
  let last = Number.NEGATIVE_INFINITY
  let seen = false
  let presses = 0
  return {
    press: () => {
      const at = now()
      seen ||= at - last <= windowMs
      last = at
      presses++
    },
    seen: () => seen,
    presses: () => presses,
  }
}

export function pressCountedIn(file: string | undefined, ctrlC: { press: () => void, presses: () => number }): () => void {
  return () => {
    ctrlC.press()
    if (file !== undefined)
      writeFileSync(file, `${ctrlC.presses()}\n`)
  }
}

export function sessionCtrlCsStillInFlight(end: SessionEnd, pressesSeenDuringSession: number): number {
  return end.signal === 'SIGINT' && pressesSeenDuringSession === 0 ? 1 : 0
}

export function sessionAndPauseSharingCtrlCs(
  ctrlC: { presses: () => number, seen: () => boolean },
  runSession: (prompt: string | undefined) => Promise<SessionEnd>,
): Pick<MikoLoopDeps, 'session' | 'pause'> {
  let sessionCtrlCs = 0
  let sessionEndedOnItsOwn = false
  return {
    session: async (prompt) => {
      const pressesBefore = ctrlC.presses()
      const end = await runSession(prompt)
      sessionCtrlCs = sessionCtrlCsStillInFlight(end, ctrlC.presses() - pressesBefore)
      sessionEndedOnItsOwn = end.signal !== 'SIGINT'
      return end
    },
    pause: async (ms) => {
      const end = await pauseUntilCtrlC(ms, sessionCtrlCs)
      return end === 'ctrl-c' && sessionEndedOnItsOwn && ctrlC.seen() ? 'double-ctrl-c' : end
    },
  }
}

function didNotStart(end: SessionEnd): boolean {
  return (end.code === null && end.signal === null) || SHELL_COULD_NOT_RUN_THE_COMMAND.has(end.code ?? -1)
}

export async function runMikoLoop(deps: MikoLoopDeps): Promise<number> {
  const code = await sessionsUntilTheWindowEnds(deps)
  deps.ended()
  return code
}

async function sessionsUntilTheWindowEnds(deps: MikoLoopDeps): Promise<number> {
  const next = deps.continuePrompt ?? CONTINUE_PROMPT
  let prompt = deps.status() === undefined ? undefined : next
  for (;;) {
    const before = deps.handoffMtime()
    const end = await deps.session(prompt)
    if (deps.doubleCtrlC()) {
      deps.err(DOUBLE_CTRL_C_LINE)
      return 0
    }
    if (didNotStart(end)) {
      deps.err(`${PREFIX}the session did not start: no next session`)
      return 1
    }
    if (deps.handoffMtime() === before) {
      deps.err(`${PREFIX}the session ended without rewriting ${MIKO_HANDOFF_NAME}: no next session`)
      return 0
    }
    const status = deps.status()
    if (status !== 'CONTINUE') {
      deps.err(`${PREFIX}${MIKO_HANDOFF_NAME} says STATUS: ${status ?? 'none'}: no next session`)
      return 0
    }
    deps.err(`${PREFIX}STATUS: CONTINUE: next session in ${PAUSE_MS / 1000}s, Ctrl+C now stops the loop`)
    const paused = await deps.pause(PAUSE_MS)
    if (paused === 'double-ctrl-c') {
      deps.err(DOUBLE_CTRL_C_LINE)
      return 0
    }
    if (paused === 'ctrl-c') {
      deps.err(`${PREFIX}Ctrl+C in the pause: no next session`)
      return 0
    }
    prompt = next
  }
}

export function mtimeOf(file: string): number | undefined {
  return existsSync(file) ? statSync(file).mtimeMs : undefined
}

export async function pauseUntilCtrlC(ms: number, sessionCtrlCs = 0): Promise<PauseEnd> {
  const ctrlC = new AbortController()
  let unclaimedSessionCtrlCs = sessionCtrlCs
  const abort = (): void => {
    if (unclaimedSessionCtrlCs > 0)
      unclaimedSessionCtrlCs--
    else
      ctrlC.abort()
  }
  process.on('SIGINT', abort)
  try {
    await sleep(ms, undefined, { signal: ctrlC.signal })
    return 'elapsed'
  }
  catch {
    return 'ctrl-c'
  }
  finally {
    process.off('SIGINT', abort)
  }
}

function loadedCoreOfTheNextSession(env: NodeJS.ProcessEnv): string | undefined {
  const version = coreVersionIn(exitRootOf(env, process.cwd()))
  return version === UNKNOWN ? undefined : String(version)
}

function windowRoleStamp(): RoleStamp {
  return roleStampOf('window', factoryText)
}

function askToEnd(pid: number | null): void {
  if (pid === null)
    return
  try {
    process.kill(pid, 'SIGTERM')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      throw error
  }
}

export async function runSession(command: string, prompt: string | undefined, request: string, env: NodeJS.ProcessEnv, readTable: ReadTable, pollMs: number = EXIT_POLL_MS, stampOf: () => RoleStamp = windowRoleStamp, programs: Programs = processPrograms): Promise<SessionEnd> {
  rmSync(request, { force: true })
  const client = unlessRefused(programs.start(thisSystem.shell, claudeArgv(command, prompt), { input: 'terminal', output: 'terminal', errors: 'terminal', env: { ...env, [LOOP_PID_VARIABLE]: String(process.pid), [WINDOW_VARIABLE]: WINDOW_MARK, [EXIT_REQUEST_VARIABLE]: request, [LOADED_CORE_VARIABLE]: loadedCoreOfTheNextSession(env), [LOADED_ROLE_VARIABLE]: JSON.stringify(stampOf()) } }))
  const watcher = setInterval(() => {
    const requester = requesterOf(request)
    if (!takeExitRequest(request))
      return
    if (requestEndsSession(readTable(), requester, client.pid ?? undefined))
      askToEnd(client.pid)
    else
      console.error(`${PREFIX}an exit request from pid ${requester} does not come from the session this loop started: ignored`)
  }, pollMs)
  const { exitCode, signal } = await client.ended
  clearInterval(watcher)
  return { code: exitCode, signal }
}

export function runTabSession(command: string, args: readonly string[], env: NodeJS.ProcessEnv, programs: Programs = processPrograms): number {
  return programs.runInTerminal(thisSystem.shell, ['-c', sessionScript(command), 'miko', ...args], { env: { ...env, [LOOP_PID_VARIABLE]: '', [EXIT_REQUEST_VARIABLE]: '', [LOADED_ROLE_VARIABLE]: '', [WINDOW_VARIABLE]: TAB_MODE } }).exitCode ?? 1
}

export const HANGUPS = ['SIGHUP', 'SIGTERM'] as const

export function once(work: () => void): () => void {
  let done = false
  return () => {
    if (done)
      return
    done = true
    work()
  }
}

export function endOnHangup(ended: () => void, exit: (code: number) => void): void {
  for (const signal of HANGUPS) {
    process.on(signal, () => {
      ended()
      exit(128 + os.constants.signals[signal])
    })
  }
}
