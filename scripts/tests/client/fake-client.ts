import type { ClientAdapter, Invocation, Refusal, SessionPlace, SessionReading, SessionSpec, ToolUse, Usage } from '../../ports/client/contract.js'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { codexAdapter } from '../../ports/client/codex/adapter.js'

export const FAKE_CLIENT = 'fake-client'
export const FAKE_WORK = 'work-of-the-fake.txt'
const FAKE_SESSION_VARIABLE = 'FAKE_SESSION'
const ARGV_HEAD_NAMING_THE_PROGRAM = 2
const USAGE: Usage = { input: 10, cached: 20, cacheWrite: 5, output: 7, reasoning: 0 }

type StreamLine = { type: 'session', session: string } | { type: 'tool', command: string } | { type: 'end', usage: Usage }

function streamLines(session: string): StreamLine[] {
  return [{ type: 'session', session }, { type: 'tool', command: 'git status' }, { type: 'end', usage: USAGE }]
}

export function fakeStream(session: string): string {
  return `${streamLines(session).map(line => JSON.stringify(line)).join('\n')}\n`
}

const PROGRAM = `#!/bin/sh
role="$1"; session="$2"; tree="$3"; reports="$4"; prompt="$5"
env > "$(dirname "$0")/../env-of-$role"
case "$role" in
  review) printf '{"verdict":"pass","findings":[]}' > "$reports/$session.verdict.json" ;;
  *) printf '%s' "$prompt" > "$tree/${FAKE_WORK}" ;;
esac
cat <<STREAM
${fakeStream('$session')}STREAM
`

export function installFakeClient(bin: string): void {
  mkdirSync(bin, { recursive: true })
  const program = path.join(bin, FAKE_CLIENT)
  writeFileSync(program, PROGRAM)
  chmodSync(program, 0o755)
}

export function environmentSeenBy(bin: string, role: string): string[] {
  const seen = readFileSync(path.join(bin, '..', `env-of-${role}`), 'utf8')
  return [...seen.matchAll(/^(\w+)=/gm)].map(match => match[1]!)
}

function invocationOf({ policy, role, session, cwd, addDirs, prompt }: SessionSpec): Invocation | Refusal {
  if (policy.form === 'window' || role === 'ladder')
    return { kind: 'refused', reason: `the fake client runs no session of the role ${role}` }
  return { command: FAKE_CLIENT, args: [role, session, cwd, addDirs[0] ?? '', prompt], env: {}, stdin: null }
}

function textOf(file: string | null): string {
  return file !== null && existsSync(file) ? readFileSync(file, 'utf8') : ''
}

function linesOf(place: SessionPlace): StreamLine[] {
  return textOf(place.stdoutPath).slice(place.stdoutFrom ?? 0, place.stdoutTo).split('\n').filter(line => line !== '').map(line => JSON.parse(line) as StreamLine)
}

function endOf(place: SessionPlace, ended: boolean): Pick<SessionReading, 'end' | 'failure'> {
  if (ended)
    return { end: 'completed', failure: null }
  return place.exitCode === null || place.exitCode === 0 ? { end: 'missing', failure: null } : { end: 'failed', failure: textOf(place.stderrPath).trim() }
}

function readingOf(place: SessionPlace): SessionReading {
  const lines = linesOf(place)
  const end = lines.find(line => line.type === 'end')
  return {
    ...endOf(place, end !== undefined),
    usage: end?.usage ?? null,
    costUsd: null,
    turns: null,
    durationMs: null,
    model: null,
    denials: null,
    toolUses: lines.flatMap((line): ToolUse[] => line.type === 'tool' ? [{ kind: 'exec', command: line.command, path: null }] : []),
    journal: 'unreadable',
    lastSteps: null,
    contextTokens: null,
    clientSession: place.session,
    resultText: null,
    reportedUsage: null,
  }
}

function runsTheFake(argv: string): boolean {
  return argv.split(/\s+/).slice(0, ARGV_HEAD_NAMING_THE_PROGRAM).some(word => path.basename(word) === FAKE_CLIENT)
}

export const fakeClient: ClientAdapter = {
  ...codexAdapter,
  id: FAKE_CLIENT,
  capabilities: {
    identity: 'assigned',
    ladder: false,
    reports: { cost: false, turns: false, model: false, denials: false, journal: false },
    guarantees: { allowlist: true, writeConfinement: true, mcpOff: true, toolNarrowing: true, guardFailsClosed: true },
  },
  invocation: invocationOf,
  confinement: () => 'own',
  window: () => ({ kind: 'refused', reason: 'the fake client opens no window' }),
  reading: readingOf,
  processes: {
    isClient: runsTheFake,
    sessionMarker: session => session,
    processNames: [FAKE_CLIENT],
    isolationCommand: () => [FAKE_CLIENT],
    cardIsolationCommand: () => [FAKE_CLIENT],
  },
  envPrefixes: ['FAKE_'],
  ownSession: env => env[FAKE_SESSION_VARIABLE] ?? null,
}
