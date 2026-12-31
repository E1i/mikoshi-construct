import type { Status } from '../core/session/handoff-status.js'
import type { Programs, StartedProgram } from '../ports/child-process.js'
import type { Invocation, RoleTextName, RoleTexts, SessionReading, SessionServer } from '../ports/client/contract.js'
import type { TurnClient } from '../ports/client/index.js'
import type { FollowedTree, TreeKnown } from '../ports/process/index.js'
import type { SessionFence } from '../ports/session.js'
import type { ExitReadings, Reading } from './eddies-measure.js'
import type { WindowCommands } from './loop.js'
import type { MoveAfterTurn } from './turn-watch.js'
import type { PendingWake } from './watch.js'
import { closeSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { builtEntry } from '../core/layout/built-entry.js'
import { messageOf } from '../core/layout/errors.js'
import { windowTurnPolicy } from '../policy/role-contract.js'
import { waitWithNoFailureIn } from '../ports/client/contract.js'
import { endStarted, followTree, systemPrograms } from '../ports/process/index.js'
import { factoryText } from '../ports/repository-text.js'
import { clientInvocation, sessionEnv } from '../ports/session.js'
import { stopReasonOf, UNKNOWN } from './eddies-measure.js'
import { MIKO_HANDOFF_NAME, PREFIX } from './loop.js'
import { appendTurnLine, turnLineOf, TurnUsages } from './turn-line.js'
import { createdAnew } from './unlinked-files.js'
import { POLL_MS } from './watch.js'
import { unlinkedTextUnder } from './window-fence.js'
import { MOVES_WITH_NO_REQUEST, ROLE_TEXT_USES, toldInThePrompt } from './window-laws.js'
import { CORE_FILE } from './window-start-set.js'

export const TURN_LIMIT_MS = 4 * 60 * 60_000
export const SESSION_LOOK_MS = 200
export const BEAT_LOOK_MS = 30_000
const NEW_SESSION = 'a-new-window-session'
const TURNS_WITH_NOTHING_NEW = 2
const TURNS_WITH_NO_HANDOFF = 2
const SERVER_NAME = 'construct'
const SERVER_VARIABLES = ['CONSTRUCT_', 'MIKO_'] as const
const NO_SUBAGENTS = 'This client starts no subagent: do the work of a role in a session of its own, after a handoff, or leave it to a card.'

export const HANDOFF_ALONE = `this session is at its line and the turn before this one wrote no new ${MIKO_HANDOFF_NAME}: write the handoff now and start no new work; a new session goes on from it`

export const LOOP_STARTED = 'the loop started, and the handoff is to be continued'
export const NO_NEW_HANDOFF = `the turn before this one ended without a new ${MIKO_HANDOFF_NAME}; this turn must write it, or the loop ends`
export const RAN_PAST_ITS_LIMIT = 'the turn before this one ran past its time limit and was ended by the loop'
export const RESTS = `${PREFIX}two turns in a row changed neither ${MIKO_HANDOFF_NAME} nor any event of this window: the loop starts no further turn by itself and waits for the bus or a typed line`
export const NO_CORE = `${PREFIX}the text of the window core cannot be read: no turn starts`
export const WAITS_FOR_THE_BUS = `${PREFIX}waiting for an event of the bus or a typed line`
export const WAITS_FOR_THE_OWNER = `${PREFIX}${MIKO_HANDOFF_NAME} says STATUS: OWNER: waiting for the owner's answer in the bus or a typed line`
export const TURN_ENDED_BY_CTRL_C = `${PREFIX}Ctrl+C ended the turn; a second one ends the loop`
export const LOOP_ENDED_BY_CTRL_C = `${PREFIX}double Ctrl+C: the loop ends`
export const ENDED_WITH_NO_HANDOFF = `${PREFIX}a second turn in a row ended without a new ${MIKO_HANDOFF_NAME}: no next turn`

export function ownerLineReason(line: string): string {
  return `the owner typed in the terminal of the loop: ${line}`
}

export function ownCardReason(card: number): string {
  return `window card #${card} is running with no PR and no open owner wait; take its next step`
}

export function wakeReason(line: string): string {
  return `the bus woke the window: ${line}`
}

export type ReadText = (file: string) => string | null

export interface RoleTextHere {
  place: string
  when: string
  text: string
}

export function roleTextsHere(client: RoleTexts, read: ReadText): RoleTextHere[] {
  return (Object.keys(ROLE_TEXT_USES) as RoleTextName[]).flatMap((name) => {
    const place = client.roleText(name)
    const text = typeof place === 'string' ? textOrNull(() => read(place)) : null
    return typeof place !== 'string' || text === null ? [] : [{ place, when: ROLE_TEXT_USES[name], text }]
  })
}

function textOrNull(read: () => string | null): string | null {
  try {
    return read()
  }
  catch {
    return null
  }
}

function rolesSection(roles: readonly RoleTextHere[], subagents: boolean): string[] {
  const lines = roles.map(({ place, when }) => `- ${place}: read it ${when}`)
  return lines.length === 0 ? [] : ['# The texts of the roles', [...lines, ...(subagents ? [] : [NO_SUBAGENTS])].join('\n')]
}

export interface TurnTexts {
  core: string
  handoff: string | null
  handoffFile: string
  reasons: readonly string[]
  commands: WindowCommands
  roles: readonly RoleTextHere[]
  subagents: boolean
}

export function turnPrompt({ core, handoff, handoffFile, reasons, commands, roles, subagents }: TurnTexts): string {
  return [
    core.trimEnd(),
    '# What nothing but this text holds here',
    toldInThePrompt().map(law => `- ${law}`).join('\n'),
    '# What the bus has no request for',
    `${MOVES_WITH_NO_REQUEST.map(({ move, why }) => `- ${move}: ${why}`).join('\n')}\nLeave such a move to the owner and name it in the handoff.`,
    ...rolesSection(roles, subagents),
    '# This turn',
    `The loop started this turn and waits for the next event itself: start no watch (${commands.watch}) and leave nothing running, because the loop ends everything the turn started. To wait is to end the turn. Before the turn ends, write the handoff with ${commands.write}, or with the tool write_handoff of the server ${SERVER_NAME}, which also takes a request to the bus and reads the board; its last STATUS: line tells the loop what follows: CONTINUE starts the next turn at once only while a window card of yours has no pull request and no open owner wait, and otherwise waits for the bus or a typed line, OWNER waits for the owner's answer, DONE ends the loop.`,
    '# Why this turn started',
    reasons.map(reason => `- ${reason}`).join('\n'),
    `# The handoff, ${handoffFile}`,
    handoff === null ? 'There is no handoff yet.' : handoff.trimEnd(),
  ].join('\n\n').concat('\n')
}

export interface TurnPlace {
  session: string | null
  cwd: string
  prompt: string
  server?: SessionServer
}

export function windowServer(env: NodeJS.ProcessEnv): SessionServer {
  const { file, loader } = builtEntry(new URL('../cli/intake-root.ts', import.meta.url), import.meta.url)
  const named = Object.entries(env).flatMap(([name, value]) => value !== undefined && SERVER_VARIABLES.some(prefix => name.startsWith(prefix)) ? [[name, value] as const] : [])
  return { name: SERVER_NAME, command: process.execPath, args: [...loader, file, 'mcp'], env: Object.fromEntries(named) }
}

export function turnInvocation({ adapter, pick }: TurnClient, { session, cwd, prompt, server }: TurnPlace, fence?: SessionFence): Invocation {
  return clientInvocation(adapter, { kind: session === null ? 'start' : 'resume', role: 'window', session: session ?? NEW_SESSION, clientSession: session, cwd, prompt, addDirs: [], pick, policy: windowTurnPolicy(), ...(server === undefined ? {} : { server }) }, { fence })
}

export function turnEnv({ adapter }: Pick<TurnClient, 'adapter'>, env: NodeJS.ProcessEnv, invocation: Invocation, marks: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { GH_TOKEN: _staysOutsideTheFence, ...session } = sessionEnv(adapter, env)
  return { ...session, ...invocation.env, ...marks }
}

export function coreTextFrom(places: readonly ReadText[]): string | null {
  return textOrNull(() => places.map(read => read(CORE_FILE)).find(text => text !== null && text.trim() !== '') ?? null)
}

export function coreTextIn(checkout: string): string | null {
  return coreTextFrom([unlinkedTextUnder(checkout), factoryText])
}

export type TurnCut = 'limit' | 'ctrl-c' | 'fault'

export type NamedSession = (session: string) => Promise<void>

export interface TurnStart {
  invocation: Invocation
  cwd: string
  env: NodeJS.ProcessEnv
  stream: string
  errors: string
  limitMs: number
}

export interface EndedTurn {
  kind: 'ended'
  session: string | null
  cut: TurnCut | null
  reading: SessionReading
}

export type TurnOutcome = EndedTurn | { kind: 'refused', reason: string }

export interface TurnParts {
  programs: Programs
  read: (place: { cwd: string, stdoutPath: string, stderrPath: string, exitCode: number | null }) => SessionReading
  follow: (leader: number) => FollowedTree
  endTree: (leader: number, known: TreeKnown) => void
  lookMs: number
}

export function machineTurnParts({ adapter }: Pick<TurnClient, 'adapter'>): TurnParts {
  return {
    programs: systemPrograms,
    read: place => adapter.reading({ session: '', ...place }),
    follow: leader => followTree(leader),
    endTree: (leader, known) => void endStarted(leader, 'SIGKILL', known),
    lookMs: SESSION_LOOK_MS,
  }
}

function startedWithItsStreams({ invocation, cwd, env, stream, errors }: TurnStart, programs: Programs): StartedProgram {
  const output = createdAnew(stream)
  const failures = createdAnew(errors)
  try {
    return programs.start(invocation.command, invocation.args, { cwd, env, input: invocation.stdin === null ? 'dropped' : 'piped', output, errors: failures })
  }
  finally {
    closeSync(output)
    closeSync(failures)
  }
}

export type StopTurn = (cut: TurnCut) => void

export async function runTurn(start: TurnStart, parts: TurnParts, named: NamedSession, running: (stop: StopTurn | null) => void = () => {}): Promise<TurnOutcome> {
  const client = startedWithItsStreams(start, parts.programs)
  const { pid } = client
  if (pid === null)
    return { kind: 'refused', reason: (await client.exited).startError?.message ?? 'the client did not start' }
  const tree = parts.follow(pid)
  let cut: TurnCut | null = null
  let exited = false
  const readNow = (exitCode: number | null): SessionReading => parts.read({ cwd: start.cwd, stdoutPath: start.stream, stderrPath: start.errors, exitCode })
  const stop: StopTurn = (why) => {
    cut ??= why
    parts.endTree(pid, { marks: tree.marks(), leaderExited: exited })
  }
  const limit = setTimeout(stop, start.limitMs, 'limit')
  running(stop)
  client.input?.on('error', () => {})
  client.input?.end(start.invocation.stdin ?? '')
  const untilNothingRuns = async (): Promise<number | null> => {
    const { exitCode } = await client.exited
    exited = true
    clearTimeout(limit)
    running(null)
    tree.stop()
    parts.endTree(pid, { marks: tree.marks(), leaderExited: true })
    return exitCode
  }
  const untilTheSessionIsNamed = async (): Promise<string | null> => {
    for (;;) {
      const lastLook = exited
      const session = readNow(null).clientSession
      if (session !== null) {
        await named(session)
        return session
      }
      if (lastLook)
        return null
      await sleep(parts.lookMs)
    }
  }
  const naming = async (): Promise<string | null> => {
    try {
      return await untilTheSessionIsNamed()
    }
    catch (error) {
      stop('fault')
      throw error
    }
  }
  const [end, session] = await Promise.allSettled([untilNothingRuns(), naming()])
  if (session.status === 'rejected')
    throw session.reason
  if (end.status === 'rejected')
    throw end.reason
  return { kind: 'ended', session: session.value, cut, reading: readNow(end.value) }
}

export interface TurnAsk {
  session: string | null
  prompt: string
}

export interface RecordedTurn {
  session: string
  startedAt: Date
  cut: TurnCut | null
  reading: SessionReading
}

export function turnRecorder({ adapter }: Pick<TurnClient, 'adapter'>, checkout: string, now: () => Date, say: (line: string) => void): (turn: RecordedTurn) => void {
  const usages = new TurnUsages(adapter.capabilities.usageAfterResume === 'total-of-the-thread')
  return ({ session, startedAt, cut, reading }) => {
    try {
      appendTurnLine(checkout, turnLineOf({ session, startedAt, endedAt: now(), end: cut ?? reading.end }, usages.ofTheTurn(session, reading.usage), reading))
    }
    catch (error) {
      say(`${PREFIX}the line of the turn was not written: ${messageOf(error)}`)
    }
  }
}

export interface TurnLoopDeps {
  status: () => Status | null | undefined
  handoffMtime: () => number | undefined
  handoffText: () => string | null
  handoffFile: string
  commands: WindowCommands
  coreText: () => string | null
  roleText: () => string
  roles: () => readonly RoleTextHere[]
  resumes: boolean
  subagents: boolean
  misaddressed: (line: string) => string | null
  recordTurn: (turn: RecordedTurn) => void
  readings: (session: string) => ExitReadings
  nextMove: () => MoveAfterTurn
  busMark: () => number
  actedSince: (mark: number) => boolean
  wake: (unsettled: readonly PendingWake[]) => PendingWake | undefined
  beat: () => void
  ownerLines: () => string[]
  exitAsked: () => boolean
  turn: (ask: TurnAsk, named: NamedSession) => Promise<TurnOutcome>
  doubleCtrlC: () => boolean
  now: () => Date
  say: (line: string) => void
  ended: () => void
  pollMs?: number
}

interface NextTurn {
  handoffAlone?: true
  reasons: string[]
  wake: PendingWake | undefined
}

interface HeldSession {
  id: string
  texts: string
}

type AfterTurn = { kind: 'end', code: number } | { kind: 'wait' } | { kind: 'next', reasons: string[] } | { kind: 'handoff', reasons: string[] } | { kind: 'again', reasons: string[], until: number }

const WAIT: AfterTurn = { kind: 'wait' }

function valueOf(reading: Reading<number>): string {
  return reading === UNKNOWN ? 'unmeasured' : String(reading)
}

export function measuredLine(session: string, { context, contextWarn, spent, spendWarn }: ExitReadings): string {
  return `${PREFIX}session ${session}: context ${valueOf(context)}, line ${valueOf(contextWarn)}; spend ${valueOf(spent)}, line ${valueOf(spendWarn)}`
}

export class TurnLoop {
  private held: HeldSession | null = null
  private readonly notes: string[] = []
  private readonly unsettled: PendingWake[] = []
  private withoutHandoff = 0
  private withNothingNew = 0

  constructor(private readonly deps: TurnLoopDeps) {}

  async run(): Promise<number> {
    try {
      return await this.turnsUntilTheWindowEnds()
    }
    finally {
      this.deps.ended()
    }
  }

  private async turnsUntilTheWindowEnds(): Promise<number> {
    let after = this.first()
    for (;;) {
      if (after.kind === 'end')
        return after.code
      const next = await this.nextTurn(after)
      if (next === null) {
        this.deps.say(LOOP_ENDED_BY_CTRL_C)
        return 0
      }
      after = await this.take(next)
    }
  }

  private first(): AfterTurn {
    const status = this.deps.status()
    if (status === 'CONTINUE' || status === null)
      return { kind: 'next', reasons: [LOOP_STARTED] }
    return this.byTheOwnCard()
  }

  private byTheOwnCard(): AfterTurn {
    const move = this.deps.nextMove()
    return move.kind === 'next-turn' ? { kind: 'next', reasons: [ownCardReason(move.card)] } : WAIT
  }

  private async nextTurn(after: Exclude<AfterTurn, { kind: 'end' }>): Promise<NextTurn | null> {
    if (after.kind === 'wait')
      this.deps.say(this.deps.status() === 'OWNER' ? WAITS_FOR_THE_OWNER : WAITS_FOR_THE_BUS)
    const kept = after.kind === 'wait' ? [] : after.reasons
    const until = after.kind === 'again' ? after.until : null
    for (;;) {
      if (this.deps.doubleCtrlC())
        return null
      if (after.kind === 'handoff')
        return { reasons: after.reasons, wake: undefined, handoffAlone: true }
      const typed = this.typedForThisWindow().map(ownerLineReason)
      const held = until !== null && this.deps.now().getTime() < until && typed.length === 0
      const wake = held ? undefined : this.deps.wake(this.unsettled)
      const reasons = [...kept, ...typed, ...(wake === undefined ? [] : [wakeReason(wake.line)])]
      if (!held && reasons.length > 0)
        return { reasons, wake }
      if (held)
        this.deps.beat()
      await sleep(this.deps.pollMs ?? POLL_MS)
    }
  }

  private typedForThisWindow(): string[] {
    return this.deps.ownerLines().filter((line) => {
      const refusal = this.deps.misaddressed(line)
      if (refusal !== null)
        this.deps.say(refusal)
      return refusal === null
    })
  }

  private async take({ reasons: given, wake, handoffAlone }: NextTurn): Promise<AfterTurn> {
    if (wake !== undefined)
      this.unsettled.push(wake)
    const reasons = [...given, ...this.notes.splice(0)]
    const core = this.deps.coreText()
    if (core === null) {
      this.deps.say(NO_CORE)
      return { kind: 'end', code: 1 }
    }
    const roles = this.deps.roles()
    const texts = JSON.stringify([core, this.deps.roleText(), roles.map(({ place, text }) => [place, text])])
    const startedAt = this.deps.now()
    const before = { mtime: this.deps.handoffMtime(), mark: this.deps.busMark() }
    const prompt = turnPrompt({ core, handoff: this.deps.handoffText(), handoffFile: this.deps.handoffFile, reasons, commands: this.deps.commands, roles, subagents: this.deps.subagents })
    const named: NamedSession = async (id) => {
      this.held = { id, texts }
      for (const carried of this.unsettled.splice(0))
        await carried.settle()
    }
    let resumed = this.sessionToResume(texts, handoffAlone === true)
    let outcome = await this.beatingThrough({ session: resumed, prompt }, named)
    if (resumed !== null && this.refusedToResume(outcome)) {
      this.deps.say(`${PREFIX}the client did not resume session ${resumed} (${this.whyNotStarted(outcome)}): a new session starts from the handoff`)
      resumed = null
      this.held = null
      outcome = await this.beatingThrough({ session: null, prompt }, named)
    }
    if (outcome.kind === 'ended' && outcome.session !== null)
      this.deps.recordTurn({ session: outcome.session, startedAt, cut: outcome.cut, reading: outcome.reading })
    if (this.deps.doubleCtrlC())
      return this.endedByTheOwner()
    if (outcome.kind === 'ended' && outcome.cut === 'ctrl-c') {
      this.deps.say(TURN_ENDED_BY_CTRL_C)
      if (outcome.session === null)
        this.notes.push(...reasons)
      return WAIT
    }
    if (outcome.kind === 'refused' || outcome.session === null) {
      this.deps.say(`${PREFIX}the turn did not start: ${this.whyNotStarted(outcome)}; no next turn, and the event that woke it stays in the bus for the next start`)
      return { kind: 'end', code: 1 }
    }
    return this.afterTurn(outcome, outcome.session, reasons, before)
  }

  private async beatingThrough(ask: TurnAsk, named: NamedSession): Promise<TurnOutcome> {
    const beating = setInterval(this.deps.beat, BEAT_LOOK_MS)
    try {
      return await this.deps.turn(ask, async (session) => {
        await named(session)
        this.deps.beat()
      })
    }
    finally {
      clearInterval(beating)
    }
  }

  private refusedToResume(outcome: TurnOutcome): boolean {
    return outcome.kind === 'refused' || (outcome.session === null && outcome.cut === null)
  }

  private whyNotStarted(outcome: TurnOutcome): string {
    if (outcome.kind === 'refused')
      return outcome.reason
    return outcome.cut === 'limit' ? 'it named no session within its time limit' : outcome.reading.failure ?? 'the client named no session'
  }

  private endedByTheOwner(): AfterTurn {
    this.deps.say(LOOP_ENDED_BY_CTRL_C)
    return { kind: 'end', code: 0 }
  }

  private afterTurn({ cut, reading }: EndedTurn, session: string, reasons: string[], before: { mtime: number | undefined, mark: number }): AfterTurn {
    if (reading.resultText !== null)
      this.deps.say(reading.resultText)
    if (this.deps.exitAsked())
      this.held = null
    const written = this.deps.handoffMtime()
    const wroteHandoff = written !== undefined && written !== before.mtime
    const limited = waitWithNoFailureIn(session, reading)
    if (limited !== null && !wroteHandoff) {
      const until = limited.waitUntil(this.deps.now())
      this.deps.say(`${PREFIX}${limited.message}: the same turn starts again at ${until}, or at a typed line`)
      return { kind: 'again', reasons, until: Date.parse(until) }
    }
    if (cut === 'limit')
      this.notes.push(RAN_PAST_ITS_LIMIT)
    if (reading.end !== 'completed')
      this.deps.say(`${PREFIX}the turn of session ${session} did not complete: ${reading.failure ?? 'its stream has no end'}`)
    if (wroteHandoff && this.deps.status() === 'DONE') {
      this.deps.say(`${PREFIX}${MIKO_HANDOFF_NAME} says STATUS: DONE: the loop ends`)
      return { kind: 'end', code: 0 }
    }
    return this.byWhatChanged(wroteHandoff, wroteHandoff || this.deps.actedSince(before.mark))
  }

  private byWhatChanged(wroteHandoff: boolean, changedAnything: boolean): AfterTurn {
    this.withoutHandoff = wroteHandoff ? 0 : this.withoutHandoff + 1
    this.withNothingNew = changedAnything ? 0 : this.withNothingNew + 1
    if (this.withNothingNew >= TURNS_WITH_NOTHING_NEW) {
      this.deps.say(RESTS)
      return WAIT
    }
    if (this.withoutHandoff >= TURNS_WITH_NO_HANDOFF) {
      this.deps.say(ENDED_WITH_NO_HANDOFF)
      return { kind: 'end', code: 0 }
    }
    if (!wroteHandoff && this.heldAtItsLine())
      return { kind: 'handoff', reasons: [HANDOFF_ALONE] }
    if (!wroteHandoff)
      this.notes.push(NO_NEW_HANDOFF)
    return this.byTheOwnCard()
  }

  private heldAtItsLine(): boolean {
    return this.held !== null && this.deps.resumes && stopReasonOf(null, this.deps.readings(this.held.id)) !== null
  }

  private sessionToResume(texts: string, handoffAlone: boolean): string | null {
    const { held } = this
    if (held === null || !this.deps.resumes)
      return null
    const why = handoffAlone && held.texts === texts ? null : this.whyANewSession(held, texts)
    if (why === null)
      return held.id
    this.deps.say(`${PREFIX}${why}: a new session starts from the handoff`)
    this.held = null
    return null
  }

  private whyANewSession({ id, texts: loaded }: HeldSession, texts: string): string | null {
    if (loaded !== texts)
      return `the window core or the role text changed since session ${id} started`
    const readings = this.deps.readings(id)
    this.deps.say(measuredLine(id, readings))
    const reason = stopReasonOf(null, readings)
    if (reason === null)
      return null
    return readings.context === UNKNOWN ? `the context of session ${id} is unmeasured and counts as at its line` : `session ${id} is at its ${reason} line`
  }
}
