import type { ClientAdapter, ClientGuarantees, ClientTranscripts, Effort, Invocation, Measured, ModelAsk, ModelPick, Refusal, RoleTextName, SessionMeasures, SessionPlace, SessionReading, SessionSpec } from '../contract.js'
import type { ClientDescription, DescribedWord, FolderDescription, Place, StreamDescription } from './schema.js'
import path from 'node:path'
import process from 'node:process'
import { VERIFY_CLIENT_COMMAND } from '../../../../src/client-record.js'
import { machineClientHome } from '../../machine-client-file.js'
import { machineDirOf } from '../../machine-limit-file.js'
import { CLIENT_DEFAULT, CLIENT_SILENT_MS, isUnmeasured, measuredOr } from '../contract.js'
import { describedCommand, describedReading } from './reader.js'
import { placesIn, withPlacesFilled } from './schema.js'

const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const PROVIDER_ENDS = '/'
const NO_WINDOW = 'this client opens no window: a description names no way to open one'
const NO_RESUME_BY_POLICY = 'the policy of this session allows no resume'
const NO_SESSION_REPORTED = 'the session cannot be resumed: no session id of this client is recorded for it, and it is not started anew in its place'
const NOT_DESCRIBED = { unmeasured: 'a description of a client gives no way to read it' }
const LIMIT_IN_THE_STREAM = { unmeasured: 'the usage limit of a described client stands in its result stream' }
const GUARANTEES: ClientGuarantees = { allowlist: false, writeConfinement: true, mcpOff: false, toolNarrowing: false, guardFailsClosed: false }
const ROLE_TEXTS_BY_PATH: Readonly<Record<RoleTextName, string>> = {
  'probe-skill': '.claude/skills/probe/SKILL.md',
  'brief-agent': '.claude/agents/brief.md',
  'scan-agent': '.claude/agents/scan.md',
  'review-agent': '.claude/agents/review.md',
}

export type VerifiedHere = (description: ClientDescription, folder: NodeJS.ProcessEnv) => Refusal | null

function refused(reason: string): Refusal {
  return { kind: 'refused', reason }
}

export const notVerifiedHere: VerifiedHere = ({ id }) => refused(`the client ${id} is not verified on this machine, so no session starts on it; run ${VERIFY_CLIENT_COMMAND} ${id}`)

function effortRefused(effort: Effort): Refusal {
  return refused(`the effort ${effort} is not carried by this client: a description names no words for an effort`)
}

function askRefusal({ role, policy, pick }: SessionSpec): Refusal | null {
  if (policy.form === 'window')
    return refused(NO_WINDOW)
  if (policy.writesTree && policy.profile !== 'sandboxed')
    return refused(`a described client writes a tree only in a session of the sandboxed profile, inside our fence: the session of the role ${role} writes its tree under the profile ${policy.profile}`)
  if ((policy.tools ?? []).length > 0)
    return refused('the policy asks for what this client does not guarantee: toolNarrowing')
  return pick.effort == null ? null : effortRefused(pick.effort)
}

interface MeasuredStart {
  words: readonly DescribedWord[]
  folder: FolderDescription
  hosts: readonly string[]
}

function streamField(stream: ClientDescription['stream'], key: 'session' | 'end'): Measured<unknown> {
  return isUnmeasured(stream) ? stream : stream[key]
}

function measuredStart({ start, resume, folder, hosts, sandboxOff, stream }: ClientDescription, kind: SessionSpec['kind']): MeasuredStart | Refusal {
  const words = kind === 'start' ? start : resume
  if (isUnmeasured(words) || isUnmeasured(folder) || isUnmeasured(hosts))
    return refused(`the client cannot be started: ${[words, folder, hosts].filter(isUnmeasured).map(({ unmeasured }) => unmeasured).join('; ')}`)
  const unread = [sandboxOff, streamField(stream, 'session'), streamField(stream, 'end')].find(isUnmeasured)
  return unread === undefined ? { words, folder, hosts } : refused(`the client cannot be started: ${unread.unmeasured}`)
}

function modelValues(model: string | null, places: readonly Place[]): Partial<Record<Place, string>> | Refusal {
  if (model === null)
    return {}
  if (!places.includes('model'))
    return refused(`the model ${model} is not carried by this client: its description holds no word with {model}`)
  if (!places.includes('provider'))
    return { model }
  const at = model.indexOf(PROVIDER_ENDS)
  return at > 0 && at < model.length - 1 ? { provider: model.slice(0, at), model: model.slice(at + 1) } : refused(`the model ${model} names no provider: this client takes <provider>/<model>`)
}

function filledWords(words: readonly DescribedWord[], values: Partial<Record<Place, string>>): string[] {
  const kept = words.filter(word => typeof word === 'string' || placesIn(word).every(place => values[place] !== undefined))
  return kept.flat().map(word => withPlacesFilled(word, values))
}

function homeOf(id: string, folder: FolderDescription, env: NodeJS.ProcessEnv): string | Refusal {
  const named = folder.variables.filter(({ subfolder }) => subfolder === '').map(({ name }) => ({ name, home: env[name] })).find(({ home }) => home)
  if (named?.home)
    return path.isAbsolute(named.home) ? named.home : refused(`${named.name} names ${named.home}, which is not an absolute folder`)
  if (!env.HOME)
    return refused(`the client ${id} has no home folder: neither its variables, nor the machine file, nor HOME names one`)
  return machineClientHome(machineDirOf(env, env.HOME), id) ?? path.join(env.HOME, folder.path)
}

function sessionToResume({ kind, policy, clientSession }: SessionSpec): Partial<Record<Place, string>> | Refusal {
  if (kind === 'start')
    return {}
  if (!policy.resumable)
    return refused(NO_RESUME_BY_POLICY)
  return clientSession ? { session: clientSession } : refused(NO_SESSION_REPORTED)
}

function isRefusal(value: object | string): value is Refusal {
  return typeof value === 'object' && 'kind' in value && value.kind === 'refused'
}

function asksOnlyForTheEnvironment({ cwd, prompt }: SessionSpec): boolean {
  return cwd === '' && prompt === ''
}

function invocationOf(description: ClientDescription, verified: VerifiedHere, spec: SessionSpec): Invocation | Refusal {
  const refusal = askRefusal(spec)
  if (refusal !== null)
    return refusal
  const start = measuredStart(description, spec.kind)
  if (isRefusal(start))
    return start
  const session = sessionToResume(spec)
  if (isRefusal(session))
    return session
  const model = modelValues(spec.pick.model, placesIn(start.words))
  if (isRefusal(model))
    return model
  const args = filledWords(start.words, { tree: spec.cwd, prompt: spec.prompt, ...session, ...model })
  const home = homeOf(description.id, start.folder, process.env)
  if (isRefusal(home))
    return home
  const env = Object.fromEntries(start.folder.variables.map(({ name, subfolder }) => [name, path.join(home, subfolder)]))
  const unverified = asksOnlyForTheEnvironment(spec) ? null : verified(description, env)
  if (unverified !== null)
    return unverified
  return { command: description.program, args, env, stdin: null, fenceNeeds: { home, hosts: start.hosts, silentMs: CLIENT_SILENT_MS } }
}

function modelFor({ strength, effort, configured }: ModelAsk): ModelPick | Refusal {
  if (effort !== null)
    return effortRefused(effort)
  if (configured === null && strength !== CLIENT_DEFAULT)
    return refused(`the strength ${strength} is not carried by this client: a description names no model of a strength`)
  return { model: configured?.name ?? null, effort: null }
}

const NOTHING_MEASURED: SessionMeasures = {
  startedAt: NOT_DESCRIBED,
  firstReply: NOT_DESCRIBED,
  lastReply: NOT_DESCRIBED,
  context: NOT_DESCRIBED,
  contextSource: NOT_DESCRIBED,
  startContext: NOT_DESCRIBED,
  readBeforeEdit: NOT_DESCRIBED,
  model: NOT_DESCRIBED,
  spend: NOT_DESCRIBED,
  spendBasis: NOT_DESCRIBED,
  subagents: NOT_DESCRIBED,
  crawlers: NOT_DESCRIBED,
  skills: NOT_DESCRIBED,
  stoppedTasks: NOT_DESCRIBED,
  lastSteps: NOT_DESCRIBED,
  usageLimit: LIMIT_IN_THE_STREAM,
  ownerMessages: NOT_DESCRIBED,
}

const NO_TRANSCRIPTS: ClientTranscripts = {
  exists: () => false,
  text: () => null,
  carry: () => false,
  startOverhead: () => NOT_DESCRIBED,
  journal: () => NOT_DESCRIBED,
}

const NOTHING_DESCRIBED: StreamDescription = { session: NOT_DESCRIBED, end: NOT_DESCRIBED, failure: NOT_DESCRIBED, commands: NOT_DESCRIBED, writes: NOT_DESCRIBED, usage: NOT_DESCRIBED, message: NOT_DESCRIBED, limit: NOT_DESCRIBED }

function markOfASession({ id, folder, prefixes }: ClientDescription, env: NodeJS.ProcessEnv): string | null {
  const settings = isUnmeasured(folder) ? [] : folder.variables.map(({ name }) => name)
  const mark = Object.keys(env).find(name => measuredOr(prefixes, []).some(prefix => name.startsWith(prefix)) && !settings.includes(name) && env[name]?.trim())
  return mark === undefined ? null : `of ${id}, whose variable ${mark} is set`
}

export function describedAdapter(description: ClientDescription, verified: VerifiedHere = notVerifiedHere): ClientAdapter {
  const { id, program, start } = description
  const stream = measuredOr(description.stream, NOTHING_DESCRIBED)
  const usage = measuredOr(stream.usage, null)
  const isolationCommand = (): string[] => [program, ...measuredOr(start, []).filter(word => typeof word === 'string' && placesIn([word]).length === 0) as string[]]
  return {
    id,
    capabilities: {
      identity: 'reported',
      ladder: false,
      ...(usage?.take === 'last' ? { usageAfterResume: 'total-of-the-thread' as const } : {}),
      reports: { cost: false, turns: false, model: false, denials: false, journal: false },
      guarantees: { ...GUARANTEES },
    },
    invocation: spec => invocationOf(description, verified, spec),
    confinement: () => 'fence',
    window: () => refused(NO_WINDOW),
    wakeWords: null,
    reading: (place: SessionPlace): SessionReading => describedReading(stream, place),
    streamedCommand: line => describedCommand(stream, line),
    measure: () => ({ ...NOTHING_MEASURED }),
    transcripts: NO_TRANSCRIPTS,
    models: () => null,
    modelFor,
    processes: {
      isClient: argv => argv.split(/\s+/).slice(0, ARGV_HEAD_NAMING_THE_PROGRAM).some(word => path.basename(word) === program),
      sessionMarker: () => null,
      processNames: [program],
      isolationCommand,
      cardIsolationCommand: isolationCommand,
    },
    envPrefixes: measuredOr(description.prefixes, []),
    ownSession: env => markOfASession(description, env),
    projectRoot: () => null,
    isHeadless: () => false,
    compactionOverlay: () => ({}),
    roleText: name => ROLE_TEXTS_BY_PATH[name],
  }
}
