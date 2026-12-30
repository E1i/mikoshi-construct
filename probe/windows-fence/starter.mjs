import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

const NOT_STARTED_EXIT = 70
const INNER_LIMIT_MS = 90_000
const MXC_ENVIRONMENT = ['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'ProgramData', 'ProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']

const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'))

function say(facts) {
  process.stdout.write(`STARTER ${JSON.stringify(facts)}\n`)
}

function factOf(read) {
  try {
    return read()
  }
  catch (error) {
    return { error: String(error) }
  }
}

function assertNeedsNoQuotes(words) {
  const quoted = words.find(word => /[\s"^&|<>%]/.test(word))
  if (quoted !== undefined)
    throw new Error(`the probe passes no word that needs quotes: ${quoted}`)
}

async function runToExit(command, args, env) {
  const child = spawn(command, args, { cwd: spec.tree, env, shell: false, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve(code ?? signal))
  })
}

async function withoutWrapper() {
  return runToExit(spec.command[0], spec.command.slice(1), process.env)
}

function vendoredSrtWin() {
  const main = createRequire(import.meta.url).resolve('@anthropic-ai/sandbox-runtime')
  const file = path.join(path.dirname(main), '..', 'vendor', 'srt-win', process.arch, 'srt-win.exe')
  if (!existsSync(file))
    throw new Error(`srt-win.exe is not in the package: ${file}`)
  return file
}

async function throughSandboxRuntime() {
  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime')
  await SandboxManager.initialize({
    network: { allowedDomains: spec.hosts, deniedDomains: [], httpProxyPort: spec.proxyPort },
    filesystem: { denyRead: [], allowWrite: [spec.tree], denyWrite: [spec.protectedPath] },
    windows: { backend: 'srt-win', srtWin: { path: vendoredSrtWin() } },
  })
  try {
    const { argv, env } = await SandboxManager.wrapWithSandboxArgv(spec.command.join(' '), 'cmd', undefined, undefined, spec.tree)
    return await runToExit(argv[0], argv.slice(1), env)
  }
  finally {
    await SandboxManager.reset()
  }
}

function mxcRequest() {
  const readable = [spec.nodeFolder, spec.programs]
  const isOpenDrive = spec.reads === 'open-drive'
  const isDenied = spec.protect === 'denied'
  return {
    command: spec.command.join(' '),
    containment: { type: 'processcontainer' },
    filesystem: {
      readwritePaths: [spec.tree],
      readonlyPaths: [...readable, ...(isOpenDrive ? [spec.driveRoot] : []), ...(isDenied ? [] : [spec.protectedPath])],
      deniedPaths: [...(isOpenDrive ? [spec.home] : []), ...(isDenied ? [spec.protectedPath] : [])],
    },
    network: {
      egress: { default: 'deny' },
      ingress: { default: 'allow', hostLoopback: 'allow' },
      runtimeConfig: { networkProxy: `http://127.0.0.1:${spec.proxyPort}` },
    },
    ui: { disable: false, clipboard: 'none', allowInputInjection: false },
    workingDirectory: spec.tree,
    environment: Object.fromEntries(MXC_ENVIRONMENT.filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])),
    inheritDefaultEnvironment: false,
    timeoutMs: INNER_LIMIT_MS,
  }
}

async function throughMxc() {
  const sdk = await import('@microsoft/mxc-sdk/v1')
  const request = mxcRequest()
  say({ backends: factOf(() => sdk.getAvailableBackends()), probe: factOf(() => sdk.probe(request)) })
  const ran = await sdk.run(request)
  process.stdout.write(ran.stdout)
  process.stderr.write(ran.stderr)
  say({ exit: ran.exitCode, timedOut: ran.timedOut, warnings: ran.warnings })
  return ran.exitCode
}

const WRAPPERS = { none: withoutWrapper, srt: throughSandboxRuntime, mxc: throughMxc }

try {
  assertNeedsNoQuotes(spec.command)
  say({ innerExit: await WRAPPERS[spec.wrapper]() })
}
catch (error) {
  say({ failed: String(error), code: error?.code, details: error?.details })
  process.exitCode = NOT_STARTED_EXIT
}
process.stdout.write('', () => process.exit())
