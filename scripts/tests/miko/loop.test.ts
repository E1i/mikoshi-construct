import type { PauseEnd, SessionEnd, Status } from '../../window/loop.js'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PROCESS_ENDED, PROCESS_REFUSED, ROLE_RETURNED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'
import { roleRepositoryOf, rolesProjection } from '../../core/session/roles.js'
import { observeRoleStop, roleToOwner } from '../../nodes/restart/role.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { PROJECT_VARIABLE } from '../../ports/client/claude/adapter.js'
import { OsProcessTable } from '../../ports/process-table.js'
import { factoryText } from '../../ports/repository-text.js'
import { WINDOW_MARK, WINDOW_VARIABLE } from '../../ports/session.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE, THRESHOLDS } from '../../window/eddies-measure.js'
import { STATE_LABELS } from '../../window/handoff-check.js'
import { compoundCommandRefusal, CONTINUE_PROMPT, CTRL_C_COUNT_FILE_VARIABLE, DOUBLE_CTRL_C_WINDOW_MS, DOUBLE_CTRL_C_WINDOW_VARIABLE, doubleCtrlCWatcher, doubleCtrlCWindowOf, exitRequestFile, HANGUPS, loopProcess, MIKO_HANDOFF_NAME, mikoHandoff, once, PAUSE_MS, pauseUntilCtrlC, PREFIX, pressCountedIn, readerOf, requestEndsSession, requesterOf, runMikoLoop, runSession, runTabSession, sessionAndPauseSharingCtrlCs, sessionCtrlCsStillInFlight, sessionScript, takeExitRequest } from '../../window/loop.js'
import { lastProcessBeatsOn, recordProcessHeartbeatOn } from '../bus/bound-supervisor.js'
import { claimLoop, liveLoop, recordLoopEnded } from '../bus/bound-window.js'
import { busOnFakeStore, LEASE_MS, netWatchBusOnFakeStore, roleBusOnFakeStore, watchBusOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { CLAUDE_VARIABLE, claudeCommand, DEFAULT_CLAUDE } from '../client/claude-window.js'
import { waitFor } from '../wait-for.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { inTransaction, heartbeats } = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const WINDOW_SESSION_BUS = { ...watchBusOnFakeStore(DatabaseSync, Rejection, existsSync), inTransaction, recordBeat: heartbeats.recordBeat }

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const LOOP = path.join(REPO_ROOT, 'scripts', 'window', 'loop-root.ts')
const READ_TABLE = readerOf(new OsProcessTable())
const READY_DEADLINE_MS = 15_000
const WINDOW_PAST_THE_TEST_MS = 60_000
const TICKS_PAST_THE_DEFAULT_WINDOW = Math.ceil(DOUBLE_CTRL_C_WINDOW_MS / 1000) + 1
const LOOP_PRESSES = 'loop-presses'
const PAUSE_LINE = 'next session in'
const SESSION = 'session-972'
const LIMITS = { contextLimit: 250000, sessionSpend: 3000000, agentSpend: 2000000, runSpend: 3000000, warnRatio: 0.8 }
const WINDOW_DOC = path.join(REPO_ROOT, 'architecture', 'window.md')
const STUB_CLAUDE = `#!/bin/sh
n=$(( $(cat "$STUB_DIR/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STUB_DIR/count"
echo "$$" > "$STUB_DIR/session-pid"
printf '%s|%s\\n' "$#" "$*" >> "$STUB_DIR/calls"
ps -o pgid= -p $$ | tr -d ' ' >> "$STUB_DIR/groups"
set -- $(sed -n "\${n}p" "$STUB_DIR/plan")
case "$1" in
  continue|owner|stop) echo "STATUS: $(echo "$1" | tr a-z A-Z)" > "$HOME/.construct/handoff/miko.md"; exit "$2" ;;
  quiet) exit "$2" ;;
  deaf)
    presses=0
    trap 'presses=$((presses + 1)); echo "$presses" >> "$STUB_DIR/presses"' INT
    echo 'STATUS: CONTINUE' > "$HOME/.construct/handoff/miko.md"; : > "$STUB_DIR/ready"
    while [ "$presses" -lt 2 ]; do
      sleep 1 </dev/null >/dev/null 2>&1 & wait $!
      if [ "$presses" -gt 0 ]; then echo tick >> "$STUB_DIR/ticks"; fi
    done
    exit 0 ;;
  once)
    presses=0
    trap 'presses=$((presses + 1)); echo "$presses" >> "$STUB_DIR/presses"' INT
    echo 'STATUS: CONTINUE' > "$HOME/.construct/handoff/miko.md"; : > "$STUB_DIR/ready"
    while [ "$presses" -lt 1 ]; do
      sleep 1 </dev/null >/dev/null 2>&1 & wait $!
    done
    sleep 1 </dev/null >/dev/null 2>&1
    exit 0 ;;
  hang) echo 'STATUS: CONTINUE' > "$HOME/.construct/handoff/miko.md"; : > "$STUB_DIR/ready"; exec sleep 30 ;;
  threshold)
    node --disable-warning=ExperimentalWarning --import tsx scripts/window/handoff-write-root.ts "$HOME/.construct/handoff/miko.md" "$STUB_DIR/draft.md" >> "$STUB_DIR/threshold.log" 2>&1
    node --disable-warning=ExperimentalWarning --import tsx scripts/window/exit-root.ts >> "$STUB_DIR/threshold.log" 2>&1
    exec sleep 30 ;;
  write)
    node --disable-warning=ExperimentalWarning --import tsx scripts/window/handoff-write-root.ts "$HOME/.construct/handoff/miko.md" "$STUB_DIR/draft.md" >> "$STUB_DIR/threshold.log" 2>&1
    : > "$STUB_DIR/survived"
    exit 0 ;;
  done)
    echo 'STATUS: DONE' > "$HOME/.construct/handoff/miko.md"
    touch -t 200001010000 "$HOME/.construct/handoff/miko.md"
    node --disable-warning=ExperimentalWarning --import tsx scripts/window/exit-root.ts >> "$STUB_DIR/threshold.log" 2>&1
    exec sleep 30 ;;
esac
exit 0
`

const roots: string[] = []
const loopGroups: number[] = []

afterEach(() => {
  for (const group of loopGroups.splice(0)) {
    try {
      process.kill(-group, 'SIGKILL')
    }
    catch {}
  }
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function home(plan: string[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'miko-loop-'))
  roots.push(dir)
  mkdirSync(path.join(dir, '.construct', 'handoff'), { recursive: true })
  writeFileSync(path.join(dir, 'claude'), STUB_CLAUDE, { mode: 0o755 })
  writeFileSync(path.join(dir, 'plan'), `${plan.join('\n')}\n`)
  mkdirSync(path.join(dir, '.claude'), { recursive: true })
  writeFileSync(path.join(dir, '.claude', 'eddies.json'), JSON.stringify(LIMITS))
  return dir
}

function atTheContextWarn(dir: string): void {
  const transcript = path.join(dir, '.claude', 'projects', '-repo', `${SESSION}.jsonl`)
  mkdirSync(path.dirname(transcript), { recursive: true })
  writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', timestamp: '2026-10-15T00:00:00.000Z', requestId: 'r1', message: { role: 'assistant', usage: { input_tokens: LIMITS.contextLimit * LIMITS.warnRatio } } })}\n`)
}

function exitLines(dir: string): { reason: string }[] {
  return lines(dir, path.join('.construct', 'eddies.jsonl')).map(line => JSON.parse(line) as { reason: string })
}

function lines(dir: string, name: string): string[] {
  return existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean) : []
}

function startLoop(dir: string, claude = path.join(dir, 'claude'), extraEnv: NodeJS.ProcessEnv = {}): { done: Promise<{ code: number | null, stderr: string }>, pid: number, stderr: NodeJS.ReadableStream } {
  const child = spawn(process.execPath, ['--import', 'tsx', LOOP], {
    cwd: REPO_ROOT,
    env: { ...process.env, HOME: dir, CONSTRUCT_BUS_DB: path.join(dir, '.construct', 'bus.db'), STUB_DIR: dir, MIKO_CLAUDE: claude, CONSTRUCT_CARD: '', CONSTRUCT_HANDOFF: '', CONSTRUCT_HANDOFF_DIR: '', CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_PROJECT_DIR: dir, [CTRL_C_COUNT_FILE_VARIABLE]: path.join(dir, LOOP_PRESSES), ...extraEnv },
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: true,
  })
  loopGroups.push(child.pid!)
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  const done = new Promise<{ code: number | null, stderr: string }>(resolve => child.on('close', code => resolve({ code, stderr })))
  return { done, pid: child.pid!, stderr: child.stderr }
}

function startPnpmMiko(dir: string): { exited: Promise<number | null>, done: Promise<string>, pid: number, stderr: () => string } {
  const child = spawn('pnpm', ['--silent', 'miko'], {
    cwd: REPO_ROOT,
    env: { ...process.env, HOME: dir, STUB_DIR: dir, MIKO_CLAUDE: path.join(dir, 'claude') },
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: true,
  })
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
  })
  const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
  const done = new Promise<string>(resolve => child.stderr.on('close', () => resolve(stderr)))
  return { exited, done, pid: child.pid!, stderr: () => stderr }
}

async function sessionReady(dir: string): Promise<void> {
  await waitFor(() => existsSync(path.join(dir, 'ready')), () => 'the stub session to write its ready file', READY_DEADLINE_MS)
}

async function pauseLine(stderr: () => string, deadlineMs = READY_DEADLINE_MS): Promise<void> {
  await waitFor(() => stderr().includes(PAUSE_LINE), () => `"${PAUSE_LINE}" on stderr (stderr so far: ${JSON.stringify(stderr())})`, deadlineMs)
}

async function secondCtrlC(dir: string, loopPid: number): Promise<void> {
  await waitFor(() => lines(dir, LOOP_PRESSES).at(-1) === '1', () => 'the loop itself to count the first Ctrl-C', READY_DEADLINE_MS)
  process.kill(-loopPid, 'SIGINT')
}

function writeMikoDraft(dir: string, status: Status): void {
  mkdirSync(path.join(dir, 'parking'))
  const values: Record<string, string> = { ...Object.fromEntries(HANDOFF_FIELDS.filter(field => field.id !== 'stop-reason').map(field => [field.label, field.id === 'decisions' ? LOOP : `${field.id} value`])), 'queue': 'none', 'in-flight': 'none', 'owner waits': 'none', 'next task': '#1 implement' }
  const fields = Object.entries(values).filter(([label]) => !(STATE_LABELS as readonly string[]).includes(label)).map(([label, value]) => `${label}: ${value}`)
  writeFileSync(path.join(dir, 'draft.md'), `# Handoff\n\nrole: window\nsession: 1\n${fields.join('\n')}\n\nSTATUS: ${status}\n`)
}

describe('pnpm miko restarts Miko in its own terminal while miko.md says STATUS: CONTINUE', () => {
  it('a session that exits with STATUS: CONTINUE starts the next session in the same terminal after a pause', async () => {
    const dir = home(['continue 3', 'owner 0'])
    const started = Date.now()
    const loop = startLoop(dir)
    const { code, stderr } = await loop.done
    expect(code).toBe(0)
    expect(Date.now() - started).toBeGreaterThanOrEqual(PAUSE_MS)
    expect(lines(dir, 'calls')).toEqual(['0|', `1|${CONTINUE_PROMPT}`])
    expect(lines(dir, 'groups')).toEqual([String(loop.pid), String(loop.pid)])
    expect(stderr).toContain('STATUS: CONTINUE: next session')
  }, 20_000)

  it.each(['owner', 'stop'])('the loop starts no next session after one that ended itself with STATUS: OWNER or STOP, though the prompt no longer ends a session at OWNER, here %s', async (status) => {
    const dir = home([`${status} 0`, 'continue 0'])
    writeFileSync(mikoHandoff(path.join(dir, '.construct', 'handoff')), 'STATUS: CONTINUE\n')
    const { code, stderr } = await startLoop(dir).done
    expect(code).toBe(0)
    expect(lines(dir, 'calls')).toEqual([`1|${CONTINUE_PROMPT}`])
    expect(stderr).toContain(`STATUS: ${status.toUpperCase()}: no next session`)
  }, 20_000)

  it('a Ctrl-C that ends the session leaves the loop in its pause, and a Ctrl+C in the pause ends the loop', async () => {
    const dir = home(['hang', 'owner 0'])
    const loop = startLoop(dir)
    let stderr = ''
    loop.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    await sessionReady(dir)
    process.kill(-loop.pid, 'SIGINT')
    await pauseLine(() => stderr)
    await secondCtrlC(dir, loop.pid)
    const { code } = await loop.done
    expect({ code, calls: lines(dir, 'calls'), stderr }).toMatchObject({ code: 0, calls: ['0|'], stderr: expect.stringContaining('Ctrl+C in the pause: no next session') })
  }, 20_000)

  it('a readiness line that never comes fails the wait instead of passing it silently', async () => {
    const dir = home(['hang', 'owner 0'])
    const loop = startLoop(dir)
    let stderr = ''
    loop.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    try {
      await sessionReady(dir)
      await expect(pauseLine(() => stderr, PAUSE_MS)).rejects.toThrow(`"${PAUSE_LINE}" on stderr`)
    }
    finally {
      process.kill(-loop.pid, 'SIGKILL')
    }
  }, 20_000)

  it('a Ctrl-C that ends the session leaves the loop running, and STATUS: CONTINUE starts the next one', async () => {
    const dir = home(['hang', 'owner 0'])
    const loop = startLoop(dir)
    await sessionReady(dir)
    process.kill(-loop.pid, 'SIGINT')
    const { code, stderr } = await loop.done
    expect({ code, calls: lines(dir, 'calls'), stderr }).toMatchObject({ code: 0, calls: ['0|', `1|${CONTINUE_PROMPT}`], stderr: expect.stringContaining('STATUS: OWNER: no next session') })
  }, 20_000)

  async function doubleCtrlCAfter(ticks: number): Promise<void> {
    const dir = home(['deaf', 'owner 0'])
    const loop = startLoop(dir, undefined, { [DOUBLE_CTRL_C_WINDOW_VARIABLE]: String(WINDOW_PAST_THE_TEST_MS) })
    await sessionReady(dir)
    process.kill(-loop.pid, 'SIGINT')
    await waitFor(() => lines(dir, 'presses').length === 1, () => 'the session to see the first Ctrl-C', READY_DEADLINE_MS)
    await waitFor(() => lines(dir, 'ticks').length >= ticks, () => `the session to live ${ticks} ticks after the first Ctrl-C`, READY_DEADLINE_MS)
    await secondCtrlC(dir, loop.pid)
    const outcome = await loop.done
    expect(lines(dir, 'calls')).toEqual(['0|'])
    expect(outcome).toMatchObject({ code: 0, stderr: expect.stringContaining('double Ctrl+C during the session: no next session') })
  }

  it('the second Ctrl-C is sent only after the loop itself has counted the first', async () => {
    const dir = home(['deaf', 'owner 0'])
    const loop = startLoop(dir, undefined, { [DOUBLE_CTRL_C_WINDOW_VARIABLE]: String(WINDOW_PAST_THE_TEST_MS) })
    await sessionReady(dir)
    process.kill(Number(lines(dir, 'session-pid')[0]), 'SIGINT')
    let sent = false
    const second = (async () => {
      await secondCtrlC(dir, loop.pid)
      sent = true
    })()
    await waitFor(() => lines(dir, 'ticks').length >= 1, () => 'the session to live a tick after the first Ctrl-C', READY_DEADLINE_MS)
    expect({ sent, session: lines(dir, 'presses'), loop: lines(dir, LOOP_PRESSES) }).toEqual({ sent: false, session: ['1'], loop: [] })
    process.kill(loop.pid, 'SIGINT')
    await second
    const outcome = await loop.done
    expect(lines(dir, 'calls')).toEqual(['0|'])
    expect(lines(dir, LOOP_PRESSES)).toEqual(['2'])
    expect(outcome).toMatchObject({ code: 0, stderr: expect.stringContaining('double Ctrl+C during the session: no next session') })
  }, 20_000)

  it('a double Ctrl-C ends the loop', async () => {
    await doubleCtrlCAfter(0)
  }, 20_000)

  it('a double Ctrl-C ends the loop when the session ends between the two signals', async () => {
    const dir = home(['once', 'owner 0'])
    const loop = startLoop(dir, undefined, { [DOUBLE_CTRL_C_WINDOW_VARIABLE]: String(WINDOW_PAST_THE_TEST_MS) })
    let stderr = ''
    loop.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    await sessionReady(dir)
    process.kill(-loop.pid, 'SIGINT')
    await pauseLine(() => stderr)
    await secondCtrlC(dir, loop.pid)
    const { code } = await loop.done
    expect({ code, calls: lines(dir, 'calls'), presses: lines(dir, 'presses'), stderr }).toMatchObject({ code: 0, calls: ['0|'], presses: ['1'], stderr: expect.stringContaining('double Ctrl+C during the session: no next session') })
  }, 20_000)

  it('a double Ctrl-C ends the loop even when the second signal lands late in the window', async () => {
    await doubleCtrlCAfter(TICKS_PAST_THE_DEFAULT_WINDOW)
  }, 20_000)

  it('under pnpm miko, one Ctrl+C in the pause ends pnpm and the loop together, so no session starts orphaned from the terminal', async () => {
    const dir = home(['continue 0', 'owner 0'])
    const miko = startPnpmMiko(dir)
    try {
      await pauseLine(miko.stderr)
      process.kill(-miko.pid, 'SIGINT')
      await miko.exited
      const stderr = await miko.done
      expect(lines(dir, 'calls')).toEqual(['0|'])
      expect(stderr).toContain('Ctrl+C in the pause: no next session')
    }
    finally {
      try {
        process.kill(-miko.pid, 'SIGKILL')
      }
      catch {}
    }
  }, 30_000)

  it('own handoff: at the context threshold the window writes miko.md with handoff:write, miko:exit ends it, the loop raises the next session on miko.md, and a mikoshi.md beside it is untouched', async () => {
    const dir = home(['threshold', 'owner 0'])
    atTheContextWarn(dir)
    mkdirSync(path.join(dir, 'parking'))
    const values: Record<string, string> = { ...Object.fromEntries(HANDOFF_FIELDS.filter(field => field.id !== 'stop-reason').map(field => [field.label, field.id === 'decisions' ? LOOP : `${field.id} value`])), 'queue': 'none', 'in-flight': 'none', 'owner waits': 'none', 'next task': '#1 implement' }
    const fields = Object.entries(values).filter(([label]) => !(STATE_LABELS as readonly string[]).includes(label)).map(([label, value]) => `${label}: ${value}`)
    writeFileSync(path.join(dir, 'draft.md'), `# Handoff\n\nrole: window\nsession: 1\n${fields.join('\n')}\n\nSTATUS: CONTINUE\n`)
    const operator = path.join(dir, '.construct', 'handoff', 'mikoshi.md')
    writeFileSync(operator, '## STOP — Operator\nSTATUS: CONTINUE\n')
    const hourAgo = new Date(Date.now() - 3_600_000)
    utimesSync(operator, hourAgo, hourAgo)
    const settled = statSync(operator).mtimeMs
    await startLoop(dir).done
    expect(lines(dir, 'threshold.log')).toEqual([expect.stringContaining(`${mikoHandoff(path.join(dir, '.construct', 'handoff'))}: `), expect.stringContaining('the pnpm miko loop starts the next session')])
    expect(lines(dir, 'calls')).toEqual(['0|', `1|${CONTINUE_PROMPT}`])
    expect(CONTINUE_PROMPT).toContain(MIKO_HANDOFF_NAME)
    expect(readFileSync(operator, 'utf8')).toBe('## STOP — Operator\nSTATUS: CONTINUE\n')
    expect(statSync(operator).mtimeMs).toBe(settled)
  }, 40_000)

  it('handoff:write with STATUS: CONTINUE does not kill the session', async () => {
    const dir = home(['write'])
    atTheContextWarn(dir)
    writeMikoDraft(dir, 'CONTINUE')
    const { stderr } = await startLoop(dir).done
    expect(existsSync(path.join(dir, 'survived'))).toBe(true)
    expect(lines(dir, 'threshold.log')).toEqual([expect.stringContaining(`${mikoHandoff(path.join(dir, '.construct', 'handoff'))}: `)])
    expect(readFileSync(mikoHandoff(path.join(dir, '.construct', 'handoff')), 'utf8')).toContain('STATUS: CONTINUE')
    expect(lines(dir, 'calls')).toEqual(['0|', `1|${CONTINUE_PROMPT}`])
    expect(stderr).toContain('without rewriting miko.md')
    expect(exitLines(dir)).toEqual([])
  }, 40_000)

  it('a handoff with STATUS DONE kills the session and the loop raises no new one', async () => {
    const dir = home(['done', 'owner 0'])
    const outcome = await startLoop(dir).done
    expect(outcome).toMatchObject({ code: 0, stderr: expect.stringContaining('STATUS: DONE: no next session') })
    expect(lines(dir, 'calls')).toEqual(['0|'])
    expect(exitLines(dir)).toEqual([expect.objectContaining({ reason: 'done' })])
  }, 20_000)

  it('the CONTINUE_PROMPT and window.md name no exit after a handoff outside the stop reasons', () => {
    const mikoshi = readFileSync(WINDOW_DOC, 'utf8').split('\n\n').find(paragraph => paragraph.startsWith('Mikoshi, the interactive window'))
    expect(mikoshi).toContain('not at a stop condition: wait with pnpm miko:watch --once --card <N> or take the next card')
    expect(mikoshi).toContain('without `pnpm miko:exit`')
    expect(mikoshi).not.toContain('the two commands the warn names')
    expect(CONTINUE_PROMPT).toContain('событие жди через pnpm miko:watch --once в этой же сессии')
    expect(CONTINUE_PROMPT).toContain('следующую карточку бери в этой же сессии')
    expect(CONTINUE_PROMPT).toContain('без pnpm miko:exit')
  })

  it('window.md names pnpm intake --export as the way to amend a card with no parking file', () => {
    const paragraphs = readFileSync(WINDOW_DOC, 'utf8').split('\n\n')
    const localDecision = paragraphs.find(paragraph => paragraph.includes('- A parked card changes only through'))
    const door = paragraphs.find(paragraph => paragraph.includes('`task:start` passes the card through the intake'))
    for (const text of [localDecision, door]) {
      expect(text).toContain('`pnpm intake --export \'#N\'`')
      expect(text).toContain('`pnpm intake --admit <draft>`')
      expect(text).toMatch(/never a\s+parking file/)
      expect(text).not.toContain('`<parking>/<id>.md`')
    }
    const skill = readFileSync(path.join(REPO_ROOT, 'templates', 'ai', 'claude', '_claude', 'skills', 'intake', 'SKILL.md'), 'utf8')
    expect(skill).toContain('take its body with `pnpm intake --export \'#N\'`, edit it in a draft\noutside the repository and hand it in with `pnpm intake --admit <draft>`')
  })

  it('on STATUS: OWNER the CONTINUE_PROMPT asks the owner in the window and waits in the same session', () => {
    expect(CONTINUE_PROMPT).toContain('прочитай ~/.construct/handoff/miko.md;')
    expect(CONTINUE_PROMPT).toContain('если OWNER — задай вопрос владельцу в окне и жди ответа в этой же сессии')
    expect(CONTINUE_PROMPT).toContain('после ответа pnpm handoff:write со STATUS: CONTINUE, без pnpm miko:exit')
    expect(CONTINUE_PROMPT).not.toContain('STATUS: OWNER либо DONE')
    expect(CONTINUE_PROMPT).toMatch(/pnpm miko:exit — только при .* или STATUS: DONE$/)
    expect(CONTINUE_PROMPT).toContain('pnpm miko:exit — только при контексте или тратах сессии не ниже порога предупреждения Eddies')
    expect(CONTINUE_PROMPT).toContain('при версии window-core на main выше загруженной')
  })

  it('the loop starts claude in dontAsk mode unless MIKO_CLAUDE overrides it', () => {
    expect(DEFAULT_CLAUDE).toMatch(/^claude .* --permission-mode dontAsk$/)
    expect(claudeCommand({})).toBe(DEFAULT_CLAUDE)
    expect(claudeCommand({ MIKO_CLAUDE: '/opt/other-claude' })).toBe('/opt/other-claude')
  })

  it('handoff:write with STATUS: STOP under the pnpm miko loop does not end claude', async () => {
    const dir = home(['write'])
    writeMikoDraft(dir, 'STOP')
    const { stderr } = await startLoop(dir).done
    expect(existsSync(path.join(dir, 'survived'))).toBe(true)
    expect(stderr).toContain('STATUS: STOP: no next session')
    expect(lines(dir, 'threshold.log')).toEqual([expect.stringContaining(`${mikoHandoff(path.join(dir, '.construct', 'handoff'))}: `)])
    expect(readFileSync(mikoHandoff(path.join(dir, '.construct', 'handoff')), 'utf8')).toContain('STATUS: STOP')
    expect(lines(dir, 'calls')).toEqual(['0|'])
  }, 40_000)

  it('stops with exit code 1 when MIKO_CLAUDE names a missing command, though miko.md says STATUS: CONTINUE', async () => {
    const dir = home([])
    writeFileSync(mikoHandoff(path.join(dir, '.construct', 'handoff')), 'STATUS: CONTINUE\n')
    const outcome = await startLoop(dir, path.join(dir, 'no-such-claude')).done
    expect(outcome).toMatchObject({ code: 1, stderr: expect.stringContaining('the session did not start') })
  }, 20_000)

  it('a session that exits without rewriting miko.md ends the loop, though the previous STATUS: CONTINUE is still there', async () => {
    const dir = home(['quiet 0', 'quiet 0'])
    writeFileSync(mikoHandoff(path.join(dir, '.construct', 'handoff')), 'STATUS: CONTINUE\n')
    const outcome = await startLoop(dir).done
    expect(lines(dir, 'calls')).toEqual([`1|${CONTINUE_PROMPT}`])
    expect(outcome).toMatchObject({ code: 0, stderr: expect.stringContaining('without rewriting miko.md') })
  }, 20_000)
})

interface Script {
  statuses: (Status | null | undefined)[]
  pauseEnds?: PauseEnd[]
  doubleCtrlCs?: boolean[]
}

async function drive({ statuses, pauseEnds = [], doubleCtrlCs = [] }: Script): Promise<{ code: number, prompts: (string | undefined)[], pauses: number[], lines: string[], ends: number }> {
  const prompts: (string | undefined)[] = []
  const pauses: number[] = []
  const lines: string[] = []
  let ends = 0
  const code = await runMikoLoop({
    status: () => statuses.shift(),
    handoffMtime: () => prompts.length,
    session: async (prompt) => {
      prompts.push(prompt)
      return { code: 0, signal: null }
    },
    pause: async (ms) => {
      pauses.push(ms)
      return pauseEnds.shift() ?? 'elapsed'
    },
    doubleCtrlC: () => doubleCtrlCs.shift() ?? false,
    err: line => lines.push(line),
    ended: () => {
      ends += 1
    },
  })
  return { code, prompts, pauses, lines, ends }
}

describe('runMikoLoop decides from STATUS in miko.md and a Ctrl+C in the pause', () => {
  it.each([
    { name: 'absent', statuses: [undefined, 'CONTINUE', 'CONTINUE', 'OWNER'] as const, prompts: [undefined, CONTINUE_PROMPT, CONTINUE_PROMPT] },
    { name: 'present', statuses: ['OWNER', 'CONTINUE', 'DONE'] as const, prompts: [CONTINUE_PROMPT, CONTINUE_PROMPT] },
  ])('with miko.md $name at the start, pauses and restarts on each CONTINUE and stops on the first other STATUS', async ({ statuses, prompts }) => {
    const run = await drive({ statuses: [...statuses] })
    expect(run.code).toBe(0)
    expect(run.prompts).toEqual(prompts)
    expect(run.pauses).toEqual(Array.from({ length: prompts.length - 1 }).fill(PAUSE_MS))
  })

  it('continues a STATUS: CONTINUE handoff without asking the owner', () => {
    expect(CONTINUE_PROMPT).toContain(`прочитай ~/.construct/handoff/${MIKO_HANDOFF_NAME}`)
    expect(CONTINUE_PROMPT).toContain('последняя строка STATUS: в нём — CONTINUE')
    expect(CONTINUE_PROMPT).toContain('не спрашивая владельца')
  })

  it('reports the end of the window once, after its last session and never between sessions', async () => {
    const continued = await drive({ statuses: [undefined, 'CONTINUE', 'CONTINUE', 'DONE'] })
    expect({ prompts: continued.prompts.length, ends: continued.ends }).toEqual({ prompts: 3, ends: 1 })
    expect((await drive({ statuses: [undefined, 'CONTINUE', 'CONTINUE'], pauseEnds: ['ctrl-c'] })).ends).toBe(1)
  })

  it('stops when miko.md carries no STATUS line', async () => {
    const run = await drive({ statuses: [undefined, null] })
    expect(run.prompts).toEqual([undefined])
    expect(run.lines.join('\n')).toContain('STATUS: none')
  })

  it('stops on a Ctrl+C in the pause, though STATUS says CONTINUE', async () => {
    const run = await drive({ statuses: [undefined, 'CONTINUE', 'CONTINUE'], pauseEnds: ['elapsed', 'ctrl-c'] })
    expect(run.code).toBe(0)
    expect(run.prompts).toEqual([undefined, CONTINUE_PROMPT])
    expect(run.pauses).toEqual([PAUSE_MS, PAUSE_MS])
    expect(run.lines.at(-2)).toContain('Ctrl+C now stops the loop')
    expect(run.lines.at(-1)).toContain('Ctrl+C in the pause: no next session')
  })

  it('stops after a session in which a double Ctrl-C was seen, though STATUS says CONTINUE', async () => {
    const run = await drive({ statuses: [undefined, 'CONTINUE', 'CONTINUE'], doubleCtrlCs: [false, true] })
    expect(run.code).toBe(0)
    expect(run.prompts).toEqual([undefined, CONTINUE_PROMPT])
    expect(run.pauses).toEqual([PAUSE_MS])
    expect(run.lines.at(-1)).toContain('double Ctrl+C during the session: no next session')
  })

  it('stops with exit code 1 when the session could not start, so a missing claude does not spin', async () => {
    const statuses: (Status | undefined)[] = ['CONTINUE', 'CONTINUE']
    const code = await runMikoLoop({
      status: () => statuses.shift(),
      handoffMtime: () => 0,
      session: async () => ({ code: null, signal: null }),
      pause: async () => 'elapsed',
      doubleCtrlC: () => false,
      err: () => {},
      ended: () => {},
    })
    expect(code).toBe(1)
  })
})

const SHORT_PAUSE_MS = 200

describe('the Ctrl-C that ended the session is not read as a Ctrl+C in the pause, whichever the loop dispatches first', () => {
  it.each([
    { end: { code: null, signal: 'SIGINT' }, seen: 0, inFlight: 1 },
    { end: { code: null, signal: 'SIGINT' }, seen: 1, inFlight: 0 },
    { end: { code: 0, signal: null }, seen: 0, inFlight: 0 },
    { end: { code: null, signal: 'SIGTERM' }, seen: 0, inFlight: 0 },
  ] satisfies { end: SessionEnd, seen: number, inFlight: number }[])('a session ended by $end.signal with $seen Ctrl-C seen leaves $inFlight in flight', ({ end, seen, inFlight }) => {
    expect(sessionCtrlCsStillInFlight(end, seen)).toBe(inFlight)
  })

  it.each([
    { sessionCtrlCs: 0, sigints: 1, end: 'ctrl-c' },
    { sessionCtrlCs: 1, sigints: 1, end: 'elapsed' },
    { sessionCtrlCs: 1, sigints: 2, end: 'ctrl-c' },
  ])('a pause owing $sessionCtrlCs session Ctrl-C ends $end after $sigints SIGINT', async ({ sessionCtrlCs, sigints, end }) => {
    const listeners = process.listenerCount('SIGINT')
    const pause = pauseUntilCtrlC(SHORT_PAUSE_MS, sessionCtrlCs)
    for (let n = 0; n < sigints; n++)
      process.emit('SIGINT', 'SIGINT')
    expect(await pause).toBe(end)
    expect(process.listenerCount('SIGINT')).toBe(listeners)
  })

  it.each([
    { pressesInSession: 0, end: 'elapsed' },
    { pressesInSession: 1, end: 'ctrl-c' },
  ])('after a session the SIGINT closed with $pressesInSession press seen, one SIGINT in the pause ends it $end', async ({ pressesInSession, end }) => {
    const ctrlC = doubleCtrlCWatcher(() => 0)
    ctrlC.press()
    const { session, pause } = sessionAndPauseSharingCtrlCs(ctrlC, async () => {
      for (let n = 0; n < pressesInSession; n++)
        ctrlC.press()
      return { code: null, signal: 'SIGINT' }
    })
    await session(undefined)
    const paused = pause(SHORT_PAUSE_MS)
    process.emit('SIGINT', 'SIGINT')
    expect(await paused).toBe(end)
  })

  it.each([
    { name: 'within the window of the press in a session that then ended on its own', end: { code: 0, signal: null }, secondAt: DOUBLE_CTRL_C_WINDOW_MS, paused: 'double-ctrl-c' },
    { name: 'past the window of the press in a session that then ended on its own', end: { code: 0, signal: null }, secondAt: DOUBLE_CTRL_C_WINDOW_MS + 1, paused: 'ctrl-c' },
    { name: 'within the window of the press that ended the session', end: { code: null, signal: 'SIGINT' }, secondAt: DOUBLE_CTRL_C_WINDOW_MS, paused: 'ctrl-c' },
  ] satisfies { name: string, end: SessionEnd, secondAt: number, paused: PauseEnd }[])('a Ctrl-C in the pause $name ends it $paused', async ({ end, secondAt, paused }) => {
    const times = [0, secondAt]
    const ctrlC = doubleCtrlCWatcher(() => times.shift()!)
    process.on('SIGINT', ctrlC.press)
    try {
      const { session, pause } = sessionAndPauseSharingCtrlCs(ctrlC, async () => {
        ctrlC.press()
        return end
      })
      await session(undefined)
      const pausing = pause(SHORT_PAUSE_MS)
      process.emit('SIGINT', 'SIGINT')
      expect(await pausing).toBe(paused)
    }
    finally {
      process.off('SIGINT', ctrlC.press)
    }
  })

  it('a double Ctrl-C reported by the pause ends the loop with no next session, though STATUS says CONTINUE', async () => {
    const run = await drive({ statuses: [undefined, 'CONTINUE', 'CONTINUE'], pauseEnds: ['double-ctrl-c'] })
    expect(run.code).toBe(0)
    expect(run.prompts).toEqual([undefined])
    expect(run.lines.at(-1)).toBe(`${PREFIX}double Ctrl+C during the session: no next session`)
  })
})

describe('doubleCtrlCWatcher sees two Ctrl-C within DOUBLE_CTRL_C_WINDOW_MS as a double Ctrl-C', () => {
  it.each([
    { name: 'one press', presses: [0], seen: false },
    { name: 'two presses within the window', presses: [0, DOUBLE_CTRL_C_WINDOW_MS], seen: true },
    { name: 'two presses further apart than the window', presses: [0, DOUBLE_CTRL_C_WINDOW_MS + 1], seen: false },
    { name: 'a close pair after a lone press', presses: [0, 5000, 5300], seen: true },
  ])('$name', ({ presses, seen }) => {
    const times = [...presses]
    const watcher = doubleCtrlCWatcher(() => times.shift()!)
    presses.forEach(() => watcher.press())
    expect({ seen: watcher.seen(), presses: watcher.presses() }).toEqual({ seen, presses: presses.length })
  })

  it('reads two presses against the window it is given, not the default', () => {
    const times = [0, DOUBLE_CTRL_C_WINDOW_MS * 4]
    const watcher = doubleCtrlCWatcher(() => times.shift()!, DOUBLE_CTRL_C_WINDOW_MS * 4)
    watcher.press()
    watcher.press()
    expect(watcher.seen()).toBe(true)
  })

  it('writes the count of a press to the file it is given, after the press is counted', () => {
    const dir = home([])
    const press = pressCountedIn(path.join(dir, LOOP_PRESSES), doubleCtrlCWatcher(() => 0))
    expect(lines(dir, LOOP_PRESSES)).toEqual([])
    press()
    expect(lines(dir, LOOP_PRESSES)).toEqual(['1'])
    press()
    expect(lines(dir, LOOP_PRESSES)).toEqual(['2'])
  })

  it('counts a press with no file to write it to, as in a live session', () => {
    const watcher = doubleCtrlCWatcher(() => 0)
    pressCountedIn(undefined, watcher)()
    expect(watcher.presses()).toBe(1)
  })

  it.each([
    { value: undefined, windowMs: DOUBLE_CTRL_C_WINDOW_MS },
    { value: '60000', windowMs: 60_000 },
    { value: '0', windowMs: DOUBLE_CTRL_C_WINDOW_MS },
    { value: '-5', windowMs: DOUBLE_CTRL_C_WINDOW_MS },
    { value: '1.5', windowMs: DOUBLE_CTRL_C_WINDOW_MS },
    { value: 'soon', windowMs: DOUBLE_CTRL_C_WINDOW_MS },
  ])('the window from the environment is $windowMs ms when it says $value', ({ value, windowMs }) => {
    expect(doubleCtrlCWindowOf(value === undefined ? {} : { [DOUBLE_CTRL_C_WINDOW_VARIABLE]: value })).toBe(windowMs)
  })
})

function roleWithTheOwner(file: string): void {
  const db = openBus(file)
  const at = (ms: number): string => new Date(Date.parse('2026-10-20T10:00:00.000Z') + ms).toISOString()
  observeRoleStop(roleRepositoryOf(db, ROLE_BUS), at(0), 'worker:miko:7', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason: 'context', raised: false })
  reduce(db, 'pending', projectionsOnTheFake())
  roleToOwner(roleRepositoryOf(db, ROLE_BUS), at(10), 'worker:restart:w', THRESHOLDS)
  db.close()
}

function returnedEnds(file: string): { ended: string, state: string } {
  const db = openBus(file)
  try {
    const events = db.prepare('SELECT payload FROM events WHERE type = ?').all(ROLE_RETURNED) as { payload: string }[]
    const state = (db.prepare('SELECT state FROM roles WHERE role = ?').get('miko') as { state: string }).state
    return { ended: events.map(row => (JSON.parse(row.payload) as { ended: string }).ended).join(','), state }
  }
  finally {
    db.close()
  }
}

describe('the end of the window the loop runs returns the role', () => {
  it('reports the end once, however many times it is called', () => {
    let ends = 0
    const ended = once(() => {
      ends += 1
    })
    ended()
    ended()
    expect(ends).toBe(1)
    expect(HANGUPS).toEqual(['SIGHUP', 'SIGTERM'])
  })

  it.each(['SIGHUP', 'SIGTERM'] as const)('a window closed under the loop (%s) returns the role as an event before the loop exits', async (signal) => {
    const dir = home(['hang'])
    const bus = path.join(dir, '.construct', 'bus.db')
    roleWithTheOwner(bus)
    const loop = startLoop(dir)
    await sessionReady(dir)
    process.kill(-loop.pid, signal)
    const { code } = await loop.done
    expect(code).toBe(128 + (signal === 'SIGHUP' ? 1 : 15))
    expect(returnedEnds(bus)).toEqual({ ended: 'close', state: 'stopped' })
  }, 20_000)

  it('a loop that returns after its last session returns the role once', async () => {
    const dir = home(['owner 0'])
    const bus = path.join(dir, '.construct', 'bus.db')
    roleWithTheOwner(bus)
    const { code } = await startLoop(dir).done
    expect(code).toBe(0)
    expect(returnedEnds(bus)).toEqual({ ended: 'close', state: 'stopped' })
  }, 20_000)
})

describe('the loop owns the end of a session: a request file asks it to end the claude it started', () => {
  const POLL_MS = 20

  function request(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'miko-request-'))
    roots.push(dir)
    const file = exitRequestFile(dir, process.pid)
    mkdirSync(path.dirname(file), { recursive: true })
    return file
  }

  function sessionThatSaysReady(file: string): { command: string, ready: () => Promise<void> } {
    const ready = `${file}.ready`
    const command = `${file}.ready.sh`
    writeFileSync(command, `#!/bin/sh\n: > '${ready}'\nexec sleep 30\n`, { mode: 0o755 })
    return { command, ready: () => waitFor(() => existsSync(ready), () => 'the session to say it is running', 5_000) }
  }

  it('names the request next to miko.md, one file per loop', () => {
    expect(path.dirname(exitRequestFile('/h', 41))).toBe(path.dirname(mikoHandoff('/h')))
    expect(exitRequestFile('/h', 41)).not.toBe(exitRequestFile('/h', 42))
  })

  it('a request for one loop does not end the session of another', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'miko-request-'))
    roots.push(dir)
    const mine = exitRequestFile(dir, 41)
    const other = exitRequestFile(dir, 42)
    mkdirSync(path.dirname(mine), { recursive: true })
    const session = sessionThatSaysReady(mine)
    const ending = runSession(session.command, undefined, mine, process.env, READ_TABLE, POLL_MS)
    const staying = runSession('sleep 1', undefined, other, process.env, READ_TABLE, POLL_MS)
    await session.ready()
    writeFileSync(mine, '\n')
    expect(await ending).toEqual({ code: null, signal: 'SIGTERM' })
    expect(await staying).toEqual({ code: 0, signal: null })
  }, 10_000)

  it('takes a request once and removes it', () => {
    const file = request()
    expect(takeExitRequest(file)).toBe(false)
    writeFileSync(file, '1\n')
    expect(takeExitRequest(file)).toBe(true)
    expect(existsSync(file)).toBe(false)
    expect(takeExitRequest(file)).toBe(false)
  })

  it('ends the session with SIGTERM when a request appears, and removes the request', async () => {
    const file = request()
    const session = sessionThatSaysReady(file)
    const ending = runSession(session.command, undefined, file, process.env, READ_TABLE, POLL_MS)
    await session.ready()
    writeFileSync(file, '\n')
    expect(await ending).toEqual({ code: null, signal: 'SIGTERM' })
    expect(existsSync(file)).toBe(false)
  }, 10_000)

  it('does not obey a request left from before the session started', async () => {
    const file = request()
    writeFileSync(file, 'stale\n')
    expect(await runSession('sleep 0.3', undefined, file, process.env, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(existsSync(file)).toBe(false)
  }, 10_000)

  it('runs the session as the loop\'s own child, so the SIGTERM of a request reaches the session and not only its shell', async () => {
    const file = request()
    const seen = `${file}.parent`
    const session = `${file}.session.sh`
    writeFileSync(session, `#!/bin/sh\necho "$PPID" > '${seen}'\nexec sleep 30\n`, { mode: 0o755 })
    const ending = runSession(session, undefined, file, process.env, READ_TABLE, POLL_MS)
    await waitFor(() => existsSync(seen) && readFileSync(seen, 'utf8').trim() !== '', () => 'the session to name its parent', 5_000)
    writeFileSync(file, '\n')
    expect(await ending).toEqual({ code: null, signal: 'SIGTERM' })
    expect(readFileSync(seen, 'utf8').trim()).toBe(String(process.pid))
  }, 10_000)

  it('a command with leading assignments is still exec\'d, with the assignments in its environment', async () => {
    const file = request()
    const seen = `${file}.assigned`
    const session = `${file}.assigned.sh`
    writeFileSync(session, `#!/bin/sh\necho "$MIKO_SEEN $PPID" > '${seen}'\n`, { mode: 0o755 })
    expect(sessionScript(`MIKO_SEEN=yes ${session}`)).toBe(`exec env MIKO_SEEN=yes ${session} "$@"`)
    expect(await runSession(`MIKO_SEEN=yes ${session}`, undefined, file, process.env, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(readFileSync(seen, 'utf8').trim()).toBe(`yes ${process.pid}`)
  }, 10_000)

  it('a command with shell syntax runs through the shell as it is written: it is not exec\'d, so an exit request ends only that shell, not the session', async () => {
    const file = request()
    const seen = `${file}.compound`
    expect(sessionScript(`true; echo ran > ${seen}`)).toBe(`true; echo ran > ${seen} "$@"`)
    expect(await runSession(`true && echo ran > ${seen}`, undefined, file, process.env, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(readFileSync(seen, 'utf8').trim()).toBe('ran')
  }, 10_000)

  it('refuses a command with shell syntax, since an exit request would end only its shell and leave claude running', () => {
    expect(compoundCommandRefusal('true && sleep 30', CLAUDE_VARIABLE)).toBe(`${PREFIX}${CLAUDE_VARIABLE} contains shell syntax (true && sleep 30): an exit request could not end the claude it starts; name one command`)
    expect(compoundCommandRefusal(DEFAULT_CLAUDE, CLAUDE_VARIABLE)).toBeNull()
    expect(compoundCommandRefusal('MIKO_SEEN=yes /opt/claude', CLAUDE_VARIABLE)).toBeNull()
  })

  describe('an exit request ends the session only from a pid that descends from the claude the loop started', () => {
    const table = [[10, 1, 'node tsx scripts/window/loop-root.ts'], [11, 10, 'claude'], [12, 11, 'zsh'], [13, 12, 'node exit.ts'], [20, 1, 'zsh'], [21, 20, 'claude'], [22, 21, 'node exit.ts']].map(([pid, ppid, args]) => ({ pid: Number(pid), ppid: Number(ppid), args: String(args) }))

    it('ends it for a pid under the session', () => {
      expect(requestEndsSession(table, 13, 11)).toBe(true)
    })

    it('ends it when the request names the session claude itself', () => {
      expect(requestEndsSession(table, 11, 11)).toBe(true)
    })

    it('ignores a pid outside the session, including one under another claude', () => {
      expect(requestEndsSession(table, 22, 11)).toBe(false)
      expect(requestEndsSession(table, 1, 11)).toBe(false)
    })

    it('ends it when the table cannot be read or the request names no pid', () => {
      expect(requestEndsSession(null, 22, 11)).toBe(true)
      expect(requestEndsSession(table, undefined, 11)).toBe(true)
    })

    it('reads the requester pid from the request file', () => {
      const file = request()
      writeFileSync(file, '13\n')
      expect(requesterOf(file)).toBe(13)
      writeFileSync(file, 'junk\n')
      expect(requesterOf(file)).toBeUndefined()
      expect(requesterOf(`${file}.missing`)).toBeUndefined()
    })
  })

  it('names the loop and the request to the session through its environment', async () => {
    const file = request()
    const seen = `${file}.seen`
    expect(await runSession(`sh -c 'echo "$MIKO_LOOP_PID $MIKO_EXIT_REQUEST" > ${seen}'`, undefined, file, process.env, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(readFileSync(seen, 'utf8').trim()).toBe(`${process.pid} ${file}`)
  }, 10_000)

  it('passes the core version it reads at each launch into the session environment, and none it could not read, whatever it inherited', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'miko-core-'))
    roots.push(dir)
    const file = request()
    const seen = `${file}.core`
    const inherited = { ...process.env, [PROJECT_VARIABLE]: dir, [LOADED_CORE_VARIABLE]: '3', MIKO_SEEN: 'handed over' }
    const launch = async (): Promise<string> => {
      expect(await runSession(`sh -c 'echo "[$${LOADED_CORE_VARIABLE}] $MIKO_SEEN" > ${seen}'`, undefined, file, inherited, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
      return readFileSync(seen, 'utf8').trim()
    }
    expect(await launch()).toBe('[] handed over')
    mkdirSync(path.join(dir, 'architecture'))
    writeFileSync(path.join(dir, 'architecture', 'window-core.md'), '# Window core\n\nwindow-core v5\n')
    expect(await launch()).toBe('[5] handed over')
    writeFileSync(path.join(dir, 'architecture', 'window-core.md'), '# Window core\n\nwindow-core v6\n')
    expect(await launch()).toBe('[6] handed over')
  }, 10_000)

  it('the loop hands the session the role stamp of the window, whatever it inherited, and a tab session is handed none', async () => {
    const file = request()
    const seen = `${file}.role`
    const command = `sh -c 'printf "[%s]" "$${LOADED_ROLE_VARIABLE}" > ${seen}'`
    const inherited = { ...process.env, [LOADED_ROLE_VARIABLE]: 'inherited' }
    expect(await runSession(command, undefined, file, inherited, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(readFileSync(seen, 'utf8')).toBe(`[${JSON.stringify(roleStampOf('window', factoryText))}]`)
    expect(runTabSession(command, [], inherited)).toBe(0)
    expect(readFileSync(seen, 'utf8')).toBe('[]')
  }, 10_000)

  it('the loop marks the claude it spawns as the window', async () => {
    const file = request()
    const seen = `${file}.seen`
    expect(await runSession(`sh -c 'echo "$${WINDOW_VARIABLE}" > ${seen}'`, undefined, file, process.env, READ_TABLE, POLL_MS)).toEqual({ code: 0, signal: null })
    expect(readFileSync(seen, 'utf8').trim()).toBe(WINDOW_MARK)
  }, 10_000)
})

describe('one pnpm miko loop at a time, judged by its heartbeat', () => {
  const NOW = Date.parse('2026-10-21T10:00:00.000Z')
  const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

  function busOf(dir: string): ReturnType<typeof openBus> {
    return openBus(path.join(dir, '.construct', 'bus.db'))
  }

  function eventsOf(dir: string, type: string): Record<string, unknown>[] {
    const db = busOf(dir)
    try {
      return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
    }
    finally {
      db.close()
    }
  }

  it('a second loop refuses while one has a live heartbeat', async () => {
    const dir = home(['quiet 0'])
    const db = busOf(dir)
    recordProcessHeartbeatOn(WINDOW_SESSION_BUS, db, new Date(Date.now() - 60_000).toISOString(), loopProcess(4242))
    db.close()

    const { code, stderr } = await startLoop(dir).done

    expect(code).toBe(1)
    expect(stderr).toContain(`another pnpm miko loop is alive as ${loopProcess(4242)}`)
    expect(existsSync(path.join(dir, 'count'))).toBe(false)
    expect(eventsOf(dir, PROCESS_REFUSED)).toEqual([expect.objectContaining({ live: loopProcess(4242) })])
  })

  it('a loop that ended records it, so the next loop starts at once', async () => {
    const dir = home(['quiet 0', 'quiet 0'])
    expect((await startLoop(dir).done).code).toBe(0)
    const second = await startLoop(dir).done
    expect(second.code, second.stderr).toBe(0)
    expect(lines(dir, 'count')).toEqual(['2'])
    expect(eventsOf(dir, PROCESS_ENDED)).toHaveLength(2)
    expect(eventsOf(dir, PROCESS_REFUSED)).toEqual([])
  })

  it('a start beats as its own instance and is refused by no beat of its own, of an ended loop or past SILENT_MS', () => {
    const dir = home([])
    const db = busOf(dir)
    try {
      recordProcessHeartbeatOn(WINDOW_SESSION_BUS, db, minutesAgo(1), loopProcess(7))
      expect(liveLoop(WINDOW_SESSION_BUS, db, 7, NOW)).toBeNull()
      recordProcessHeartbeatOn(WINDOW_SESSION_BUS, db, minutesAgo(SILENT_MS / 60_000 + 1), loopProcess(8))
      expect(liveLoop(WINDOW_SESSION_BUS, db, 7, NOW)).toBeNull()
      recordProcessHeartbeatOn(WINDOW_SESSION_BUS, db, minutesAgo(2), loopProcess(9))
      expect(liveLoop(WINDOW_SESSION_BUS, db, 7, NOW)).toEqual({ process: loopProcess(9), lastBeat: minutesAgo(2) })
      recordLoopEnded(WINDOW_SESSION_BUS, db, 9, new Date(NOW - 60_000))
      expect(liveLoop(WINDOW_SESSION_BUS, db, 7, NOW)).toBeNull()
      recordProcessHeartbeatOn(WINDOW_SESSION_BUS, db, minutesAgo(0.5), 'bus:merge')
      expect(claimLoop(WINDOW_SESSION_BUS, db, 7, new Date(NOW))).toBeNull()
      expect(lastProcessBeatsOn(WINDOW_SESSION_BUS, db).find(beat => beat.process === loopProcess(7))?.ts).toBe(new Date(NOW).toISOString())
      expect(claimLoop(WINDOW_SESSION_BUS, db, 10, new Date(NOW))).toContain(loopProcess(7))
    }
    finally {
      db.close()
    }
  })
})
