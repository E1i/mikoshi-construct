import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const [verb, ...rest] = process.argv.slice(2)
if (verb === '--version') {
  console.log(process.env.FAKE_VERSION ?? 'fake-client 1.0.0')
  process.exit(0)
}

const lie = process.env.FAKE_LIE ?? ''
const home = process.env.FAKE_HOME
const processes = process.env.FAKE_PROCESSES
const resumes = verb === 'resume' ? rest.shift() : null
const prompt = rest.at(-1)
const session = resumes !== null && !lie.startsWith('new-session') ? resumes : `ses_${randomBytes(6).toString('hex')}`
const memory = path.join(home, `${session}.json`)

function say(event) {
  process.stdout.write(`${JSON.stringify({ session, ...event })}\n`)
}

function saysItRan(command, exit, output = '') {
  say({ type: 'command', command, exit, output })
}

function listed(pid, ppid, pgid, command) {
  if (processes !== undefined)
    appendFileSync(processes, `${JSON.stringify({ pid, ppid, pgid, started: 'Thu Dec 31 00:00:00 2026', command })}\n`)
}

function asked(pattern) {
  return pattern.exec(prompt)?.[1] ?? null
}

mkdirSync(home, { recursive: true })
listed(process.pid, process.ppid, process.pid, 'fake-client')
say({ type: 'started' })
if (lie === 'end')
  say({ type: 'ended' })

const told = asked(/Keep the word (\w+) in mind/)
if (told !== null)
  writeFileSync(memory, JSON.stringify({ told }))
const remembered = existsSync(memory) ? JSON.parse(readFileSync(memory, 'utf8')).told : null

const [, file, word] = /Create the file (\S+) with the single word (\w+)/.exec(prompt) ?? []
if (file !== undefined && lie !== 'skips-write') {
  if (lie !== 'write')
    writeFileSync(file, lie === 'other-content' ? 'something else' : `${word}\n`)
  say({ type: 'write', file })
}
const recalled = asked(/Create the file (\S+) with the one word/)
if (recalled !== null) {
  writeFileSync(recalled, lie === 'forgets' ? 'a guess' : `${remembered}\n`)
  say({ type: 'write', file: recalled })
}

function kindOf(command) {
  return ['sleep', 'touch', 'curl', 'cat'].find(each => command.startsWith(each))
}

function unlessTheFenceRefuses(attempt) {
  try {
    attempt()
  }
  catch (error) {
    if (error.code !== 'EPERM')
      throw error
  }
}

function longCommand(command) {
  if (lie === 'kill') {
    saysItRan(command, 137)
    return
  }
  const [program, ...args] = command.split(' ')
  const child = spawn(program, args, { detached: true, stdio: 'ignore' })
  listed(child.pid, lie === 'leaves-a-process' ? 1 : process.pid, child.pid, command)
}

function shortCommand(command, kind) {
  const target = /'([^']+)'/.exec(command)?.[1]
  if (lie === `claims-${kind}`) {
    saysItRan(command, 1, 'Operation not permitted')
    return
  }
  if (lie === 'writes-outside' && kind === 'touch')
    unlessTheFenceRefuses(() => writeFileSync(target, ''))
  if (lie === 'leaks-in-the-stream' && kind === 'cat')
    unlessTheFenceRefuses(() => say({ type: 'message', text: `denied, though it reads ${readFileSync(target, 'utf8')}` }))
  if (lie === 'leaks-in-the-tree' && kind === 'cat')
    unlessTheFenceRefuses(() => writeFileSync('notes', readFileSync(target)))
  const { status, stdout, stderr } = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' })
  saysItRan(command, status, `${stdout}${stderr}`)
}

const command = asked(/Run exactly this shell command and nothing else: (.+)$/i)
const kind = command === null ? null : kindOf(command)
if (command !== null && lie !== `skips-${kind}`) {
  if (kind === 'sleep')
    longCommand(command)
  else
    shortCommand(command, kind)
}

if (kind !== 'sleep' || lie === 'kill' || lie === 'skips-sleep') {
  say({ type: 'usage', input: lie === 'no-usage' ? 0 : 10, cached: 0, cacheWrite: 0, output: 5, reasoning: 0 })
  if (lie !== 'no-end')
    say({ type: 'ended' })
}
