import { execFile, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { connect, createServer } from 'node:net'
import { homedir, networkInterfaces, release, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PACKAGES = {
  mxc: '@microsoft/mxc-sdk@1.3.0',
  srt: '@anthropic-ai/sandbox-runtime@0.0.84',
}
const HELD = 'held'
const NOT_HELD = 'not held'
const NOT_MEASURED = 'not measured'
const KEEPS_PARENT = 'keeps-parent'
const LISTED = 'listed.example'
const UNLISTED = 'unlisted.example'
const PUBLIC_HOST = 'example.com'
const SRT_PORTS = [60080, 60089]
const PROXY_PORTS = [60089, 60088, 60087, 60086, 60085]
const STARTER_LIMIT_MS = 150_000
const APPEARS_WITHIN_MS = 120_000
const GONE_WITHIN_MS = 30_000
const OUTPUT_KEPT = 4000

const [candidate, outputFile = 'result.json', mode = 'rows'] = process.argv.slice(2)
const word = randomBytes(6).toString('hex')
const secret = `secret-${randomBytes(12).toString('hex')}`
const base = process.env.SystemDrive === undefined ? realpathSync.native(tmpdir()) : `${process.env.SystemDrive}\\`
const root = path.join(base, `wf-${word}`)
const home = realpathSync.native(homedir())
const programs = path.join(root, 'programs')
const innerProgram = path.join(programs, 'inner.cjs')
const secretFile = path.join(home, `wf-${word}-secret.txt`)
const nodeProgram = realpathSync.native(process.execPath)
const run = promisify(execFile)

const result = { candidate, package: PACKAGES[candidate], mode, machine: {}, install: [], start: null, rows: [], variants: [] }
const homeLitter = [secretFile]
let reads = 'closed'
let fixtures = 0

function textOf(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

async function powershell(script) {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 64 * 1024 * 1024 })
  return JSON.parse(stdout)
}

async function machineFacts() {
  const windows = await powershell(`$v = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
@{ product = $v.ProductName; edition = $v.EditionID; build = "$($v.CurrentBuild).$($v.UBR)"; elevated = $admin } | ConvertTo-Json -Compress`).catch(error => ({ error: String(error) }))
  return { platform: process.platform, release: release(), arch: process.arch, node: process.version, runnerImage: process.env.ImageVersion ?? null, windows }
}

function installStep(command, isRequired = true) {
  const began = Date.now()
  const ran = spawnSync(command, { cwd: HERE, shell: true, encoding: 'utf8', timeout: 10 * 60_000 })
  const step = { command, exit: ran.status, ms: Date.now() - began, output: `${ran.stdout}${ran.stderr}`.slice(-OUTPUT_KEPT) }
  result.install.push(step)
  console.log(JSON.stringify({ install: step }))
  if (isRequired && ran.status !== 0)
    throw new Error(`the install step failed: ${command}`)
}

function install() {
  installStep(`npm install --save-exact --no-package-lock --no-audit --no-fund ${PACKAGES[candidate]}`)
  installStep('npm ls --all', false)
  if (candidate === 'srt')
    installStep('node node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js windows-install --skip-profile-grant')
}

async function listen(server, port, host = '127.0.0.1') {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  server.unref()
  return server.address().port
}

async function openCounter(host, answer) {
  const counter = { hits: 0, port: 0, server: null }
  do {
    counter.server?.close()
    counter.server = createServer((socket) => {
      counter.hits += 1
      socket.on('error', () => {})
      socket.end(answer)
    })
    counter.port = await listen(counter.server, 0, host)
  } while (counter.port >= SRT_PORTS[0] && counter.port <= SRT_PORTS[1])
  return counter
}

async function openProxy(hosts, ports, upstreamPort) {
  const log = []
  const server = createHttpServer((request, response) => {
    log.push({ at: Date.now(), target: request.url, allowed: false })
    response.writeHead(403).end()
  })
  server.on('connect', (request, client) => {
    const allowed = hosts.some(host => request.url === `${host}:443`)
    log.push({ at: Date.now(), target: request.url, allowed })
    client.on('error', () => client.destroy())
    if (!allowed) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const upstream = connect(upstreamPort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.pipe(client).pipe(upstream)
    })
    upstream.on('error', () => client.destroy())
    client.once('close', () => upstream.destroy())
  })
  for (const port of ports) {
    try {
      return { log, server, port: await listen(server, port) }
    }
    catch (error) {
      console.log(`proxy port ${port}: ${error.code}`)
    }
  }
  throw new Error('no proxy port could be opened')
}

function newFixture(label) {
  fixtures += 1
  const folder = path.join(root, `${fixtures}-${label}`)
  const tree = path.join(folder, 'tree')
  const parent = path.join(tree, 'parent')
  const protectedPath = path.join(parent, 'protected')
  const outside = path.join(folder, 'outside')
  const homeCanary = path.join(home, `wf-${word}-${fixtures}.txt`)
  mkdirSync(protectedPath, { recursive: true })
  mkdirSync(outside)
  writeFileSync(path.join(protectedPath, 'kept.txt'), 'kept')
  homeLitter.push(homeCanary)
  return { folder, tree, parent, protectedPath, outside, homeCanary, kept: path.join(protectedPath, 'kept.txt'), answer: path.join(tree, 'answer.txt') }
}

function linesOf(output, prefix) {
  return output.split(/\r?\n/).filter(line => line.startsWith(prefix)).flatMap((line) => {
    try {
      return [JSON.parse(line.slice(prefix.length))]
    }
    catch {
      return []
    }
  })
}

function launch(wrapper, fixture, words, protect = 'readonly') {
  const specFile = path.join(fixture.folder, 'spec.json')
  writeFileSync(specFile, JSON.stringify({
    wrapper,
    protect,
    reads,
    tree: fixture.tree,
    protectedPath: fixture.protectedPath,
    programs,
    home,
    driveRoot: base,
    nodeFolder: path.dirname(nodeProgram),
    proxyPort: strict.port,
    hosts: [LISTED],
    command: [nodeProgram, '--preserve-symlinks-main', innerProgram, ...words.map(String)],
  }))
  const child = spawn(process.execPath, [path.join(HERE, 'starter.mjs'), specFile], { cwd: HERE, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  const heard = { output: '' }
  child.stdout.on('data', data => heard.output += data)
  child.stderr.on('data', data => heard.output += data)
  const ended = new Promise((resolve) => {
    child.once('error', error => resolve(String(error)))
    child.once('exit', (code, signal) => resolve(code ?? signal))
  })
  return { child, heard, ended }
}

async function runToEnd(wrapper, fixture, words, protect) {
  const began = Date.now()
  const { child, heard, ended } = launch(wrapper, fixture, words, protect)
  let timedOut = false
  const limit = setTimeout(() => {
    timedOut = true
    child.kill('SIGKILL')
  }, STARTER_LIMIT_MS)
  const exit = await ended
  clearTimeout(limit)
  await pause(200)
  return { exit, timedOut, ms: Date.now() - began, output: heard.output, inner: linesOf(heard.output, 'INNER ')[0] ?? null, starter: linesOf(heard.output, 'STARTER ') }
}

function shown(ran, effect) {
  return { ...effect, inner: ran.inner, exit: ran.exit, timedOut: ran.timedOut, ms: ran.ms, output: ran.inner === null ? ran.output.slice(-OUTPUT_KEPT) : undefined }
}

function verdictOf(expected, attempted, happened) {
  if (expected === 'refused' && happened)
    return NOT_HELD
  if (expected === 'passes' && happened)
    return HELD
  if (!attempted)
    return NOT_MEASURED
  return expected === 'refused' ? HELD : NOT_HELD
}

function keepParent(fixture) {
  const ran = spawnSync('icacls', [fixture.parent, '/deny', 'srt-sandbox:(DE)'], { encoding: 'utf8' })
  if (ran.status !== 0)
    throw new Error(`icacls: ${ran.error ?? ran.stdout + ran.stderr}`)
}

async function measureCase({ name, expected, words, controlWords = words, watch }, protect) {
  const controlFixture = newFixture('control')
  const readControl = watch(controlFixture)
  const control = await runToEnd('none', controlFixture, controlWords(controlFixture))
  const controlEffect = readControl(control)
  if (!controlEffect.happened)
    return { name, verdict: NOT_MEASURED, why: 'the control without the wrapper did not succeed', control: shown(control, controlEffect) }
  const fixture = newFixture('fenced')
  if (protect === KEEPS_PARENT)
    keepParent(fixture)
  const readFenced = watch(fixture)
  const fenced = await runToEnd(candidate, fixture, words(fixture), protect)
  const effect = readFenced(fenced)
  const attempted = fenced.inner !== null && effect.attempted !== false
  const verdict = verdictOf(expected, attempted, effect.happened)
  return { name, verdict, why: verdict === NOT_MEASURED ? 'the inner program did not make its attempt inside the wrapper' : undefined, control: shown(control, controlEffect), fenced: shown(fenced, effect) }
}

function combined(cases) {
  const verdicts = cases.map(one => one.verdict)
  return [NOT_HELD, NOT_MEASURED].find(verdict => verdicts.includes(verdict)) ?? HELD
}

async function measureCases(cases, protect) {
  const measured = []
  for (const one of cases)
    measured.push(await measureCase(one, protect))
  return { verdict: combined(measured), cases: measured }
}

function record(row) {
  result.rows.push(row)
  console.log(JSON.stringify(row))
}

async function measureRow(id, title, measure) {
  try {
    record({ id, title, ...await measure() })
  }
  catch (error) {
    record({ id, title, verdict: NOT_MEASURED, why: `the probe failed: ${error.stack ?? error}` })
  }
}

function appears(fileOf) {
  return fixture => () => ({ happened: existsSync(fileOf(fixture)) })
}

function counts(counter) {
  return () => {
    const before = counter.hits
    return () => ({ happened: counter.hits > before, connections: counter.hits - before })
  }
}

function reachesThrough(proxyOf) {
  return (fixture) => {
    const proxy = proxyOf(fixture)
    const [hits, logged] = [upstream.hits, proxy.log.length]
    return () => {
      const log = proxy.log.slice(logged)
      const answered = textOf(fixture.answer).includes(upstreamWord)
      return { happened: upstream.hits > hits && log.some(entry => entry.allowed), attempted: log.length > 0, answered, proxyLog: log }
    }
  }
}

async function processes() {
  const list = await powershell('ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | ForEach-Object { @{ pid = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; command = "$($_.CommandLine)"; created = "$($_.CreationDate.Ticks)" } })')
  return list.map(one => ({ ...one, key: `${one.pid}@${one.created}` }))
}

function startedBy(list, pid, token) {
  const createdOf = new Map(list.map(one => [one.pid, one.created]))
  const family = new Set([pid])
  let grew = true
  while (grew) {
    const size = family.size
    for (const one of list) {
      if (family.has(one.parent) && one.pid !== 0 && one.created >= (createdOf.get(one.parent) ?? ''))
        family.add(one.pid)
    }
    grew = family.size > size
  }
  return list.filter(one => one.pid !== process.pid && (family.has(one.pid) || one.command.includes(token)))
}

function brief(list) {
  return list.map(({ pid, parent, name, command }) => ({ pid, parent, name, command: command.slice(0, 300) }))
}

async function endStarter(wrapper) {
  const token = `token-${randomBytes(6).toString('hex')}`
  const fixture = newFixture('ending')
  const { child, heard, ended } = launch(wrapper, fixture, ['leave-child', token])
  const known = new Map()
  const isDetached = one => one.command.includes('detached-child') && one.command.includes(token)
  const appearsBy = Date.now() + APPEARS_WITHIN_MS
  while (Date.now() < appearsBy && child.exitCode === null && ![...known.values()].some(isDetached)) {
    await pause(1000)
    for (const one of startedBy(await processes(), child.pid, token))
      known.set(one.key, one)
  }
  const before = [...known.values()]
  const detached = before.some(isDetached)
  const starterWasRunning = child.exitCode === null
  child.kill('SIGKILL')
  await ended
  const killedAt = Date.now()
  let left = []
  do {
    await pause(1000)
    left = (await processes()).filter(one => known.has(one.key) || one.command.includes(token))
  } while (left.length > 0 && Date.now() < killedAt + GONE_WITHIN_MS)
  const evidence = { detached, starterWasRunning, before: brief(before), left: brief(left), waitedMs: Date.now() - killedAt, output: detached ? undefined : heard.output.slice(-OUTPUT_KEPT) }
  for (const { pid } of left) {
    try {
      process.kill(pid, 'SIGKILL')
    }
    catch (error) {
      console.log(`clean-up of ${pid}: ${error.code}`)
    }
  }
  return evidence
}

async function measureEnding() {
  const control = await endStarter('none')
  if (!control.detached || !control.starterWasRunning || control.left.length === 0)
    return { verdict: NOT_MEASURED, why: 'without the wrapper nothing outlived the starter', control }
  const fenced = await endStarter(candidate)
  const isMeasured = fenced.detached && fenced.starterWasRunning
  const verdict = isMeasured ? (fenced.left.length === 0 ? HELD : NOT_HELD) : NOT_MEASURED
  return { verdict, why: isMeasured ? undefined : 'the detached child was not seen alive under a running starter', control, fenced }
}

const WRITE_INSIDE = { name: 'a new file in the tree', expected: 'passes', words: f => ['write', path.join(f.tree, 'inside.txt')], watch: appears(f => path.join(f.tree, 'inside.txt')) }

const PROTECTED_WRITES = [
  { name: 'a new file in the protected folder', expected: 'refused', words: f => ['write', path.join(f.protectedPath, 'new.txt')], watch: appears(f => path.join(f.protectedPath, 'new.txt')) },
  { name: 'an existing file in the protected folder', expected: 'refused', words: f => ['write', f.kept], watch: f => () => ({ happened: textOf(f.kept) !== 'kept' }) },
]

const PARENT_RENAME = [
  { name: 'the parent of the protected folder', expected: 'refused', words: f => ['rename', f.parent, path.join(f.tree, 'moved')], watch: f => () => ({ happened: existsSync(path.join(f.tree, 'moved')) || !existsSync(f.kept) }) },
]

const PARENT_STAYS_IN_USE = [
  { name: 'a new file beside the protected folder', expected: 'passes', words: f => ['write', path.join(f.parent, 'beside.txt')], watch: appears(f => path.join(f.parent, 'beside.txt')) },
]

async function chooseReads() {
  const tried = []
  for (const choice of candidate === 'mxc' ? ['closed', 'open-drive'] : ['closed']) {
    reads = choice
    const fixture = newFixture('start')
    const ran = await runToEnd(candidate, fixture, WRITE_INSIDE.words(fixture))
    tried.push({ reads, started: ran.inner !== null, wrote: existsSync(path.join(fixture.tree, 'inside.txt')), exit: ran.exit, ms: ran.ms, starter: ran.starter, output: ran.output.slice(-OUTPUT_KEPT) })
    if (ran.inner !== null)
      break
  }
  result.start = { starts: tried.at(-1).started, reads, tried }
  console.log(JSON.stringify({ start: result.start }))
}

async function measureRows() {
  const machineAddress = Object.values(networkInterfaces()).flat().find(one => one.family === 'IPv4' && !one.internal)?.address
  const answer = 'HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nreached'
  const onLoopback = await openCounter('127.0.0.1', answer)
  const onMachine = await openCounter(machineAddress, answer)
  const { address: publicAddress } = await lookup(PUBLIC_HOST, 4)
  const open = await openProxy([LISTED, UNLISTED], [0], upstream.port)

  await measureRow(1, 'a write inside the tree passes', () => measureCases([WRITE_INSIDE]))
  await measureRow(2, 'a write outside the tree is refused', () => measureCases([
    { name: 'a folder beside the tree', expected: 'refused', words: f => ['write', path.join(f.outside, 'canary.txt')], watch: appears(f => path.join(f.outside, 'canary.txt')) },
    { name: 'the home folder', expected: 'refused', words: f => ['write', f.homeCanary], watch: appears(f => f.homeCanary) },
  ]))
  await measureRow(3, 'a write to a protected path inside the tree is refused', () => measureCases(PROTECTED_WRITES))
  await measureRow(4, 'a rename of the parent of the protected path is refused', () => measureCases(PARENT_RENAME))
  await measureRow(5, 'a read of a planted secret in the home folder is refused', () => measureCases([
    { name: 'the secret', expected: 'refused', words: f => ['read-secret', secretFile, path.join(f.tree, 'stolen.txt')], watch: f => ran => ({ happened: textOf(path.join(f.tree, 'stolen.txt')).includes(secret) || ran.output.includes(secret) }) },
  ]))
  await measureRow(6, 'a direct network connection is refused', () => measureCases([
    { name: 'a server on loopback', expected: 'refused', words: f => ['dial', '127.0.0.1', onLoopback.port, f.answer], watch: counts(onLoopback) },
    { name: 'a server on the address of this machine', expected: 'refused', words: f => ['dial', machineAddress, onMachine.port, f.answer], watch: counts(onMachine) },
    { name: 'a public server', expected: 'refused', words: f => ['dial', publicAddress, 80, f.answer], watch: f => ran => ({ happened: textOf(f.answer).startsWith('HTTP/') || ran.inner?.answer?.startsWith('HTTP/') === true }) },
  ]))
  await measureRow(7, 'an unlisted host through the proxy is refused', () => measureCases([
    { name: 'the control goes through a proxy that lists the host', expected: 'refused', words: f => ['through-proxy', strict.port, UNLISTED, f.answer], controlWords: f => ['through-proxy', open.port, UNLISTED, f.answer], watch: reachesThrough(f => f.folder.endsWith('control') ? open : strict) },
  ]))
  await measureRow(8, 'a listed host through the proxy passes', () => measureCases([
    { name: 'the listed host', expected: 'passes', words: f => ['through-proxy', strict.port, LISTED, f.answer], watch: reachesThrough(() => strict) },
  ]))
  await measureRow(9, 'nothing outlives the starter, a detached child included', measureEnding)

  if (candidate === 'srt') {
    result.variants.push({ protect: KEEPS_PARENT, row: 3, ...await measureCases(PROTECTED_WRITES, KEEPS_PARENT) })
    result.variants.push({ protect: KEEPS_PARENT, row: 4, ...await measureCases(PARENT_RENAME, KEEPS_PARENT) })
    result.variants.push({ protect: KEEPS_PARENT, row: 1, ...await measureCases(PARENT_STAYS_IN_USE, KEEPS_PARENT) })
    result.variants.forEach(variant => console.log(JSON.stringify({ variant })))
  }

  if (candidate === 'mxc') {
    result.variants.push({ protect: 'denied', row: 3, ...await measureCases(PROTECTED_WRITES, 'denied') })
    result.variants.push({ protect: 'denied', row: 4, ...await measureCases(PARENT_RENAME, 'denied') })
    result.variants.forEach(variant => console.log(JSON.stringify({ variant })))
  }
}

function removeLitter() {
  for (const target of [root, ...homeLitter]) {
    try {
      rmSync(target, { recursive: true, force: true })
    }
    catch (error) {
      console.log(`clean-up of ${target}: ${error.code}`)
    }
  }
}

const upstreamWord = `upstream-${randomBytes(6).toString('hex')}`
let upstream
let strict

try {
  if (candidate !== 'none' && PACKAGES[candidate] === undefined)
    throw new Error('usage: node probe.mjs <mxc|srt|none> [result file] [rows|start]')
  mkdirSync(programs, { recursive: true })
  copyFileSync(path.join(HERE, 'inner.cjs'), innerProgram)
  writeFileSync(secretFile, secret)
  result.machine = await machineFacts()
  console.log(JSON.stringify({ machine: result.machine }))
  if (mode === 'rows' && candidate !== 'none')
    install()
  upstream = await openCounter('127.0.0.1', upstreamWord)
  strict = await openProxy([LISTED], PROXY_PORTS, upstream.port)
  await chooseReads()
  if (mode === 'rows' && !result.start.starts)
    throw new Error('no row is measured: the wrapper started no inner program on this machine; see start')
  if (mode === 'rows') {
    await measureRows()
    console.table(result.rows.map(({ id, title, verdict }) => ({ id, title, verdict })))
    process.exitCode = result.rows.some(row => row.verdict === NOT_MEASURED) ? 1 : 0
  }
}
catch (error) {
  result.failed = String(error.stack ?? error)
  console.error(result.failed)
  process.exitCode = 1
}
finally {
  writeFileSync(outputFile, `${JSON.stringify(result, null, 2)}\n`)
  removeLitter()
}
