import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts/construct/browser-lab.mjs')
const BROWSER_RUN_MS = 90_000
const HANDS_RUN_MS = 240_000
const BROWSER_LAB_RUNS = process.env.BROWSER_LAB === '1'

interface Manifest {
  [key: string]: unknown
  permissions?: string[]
  host_permissions?: string[]
  optional_permissions?: string[]
  optional_host_permissions?: string[]
}

interface Options {
  command: string
  positionals: string[]
  extension: string | undefined
  headed: boolean
  evaluate: string | undefined
  listenMs: number
  wait: string | undefined
  page: string | undefined
  profile: string | undefined
  proxy: string | undefined
}

interface LaunchOptions {
  proxy?: { server: string }
}

interface BrowserLab {
  parseArguments: (argv: string[], env?: Record<string, string>) => Options
  handsConfig: (extensionDirectory: string, profile: string, headed: boolean, proxy?: string) => { browser: { launchOptions: LaunchOptions } }
  persistentContextOptions: (options: Options, extension: { directory: string } | undefined) => LaunchOptions
  grantOptional: (manifest: Manifest) => { manifest: Manifest, granted: string[] }
  extensionId: (manifest: Manifest, directory: string) => string
  workerRequests: (events: { method: string, params: Record<string, unknown> }[]) => WorkerRequest[]
  ensureChromium: (chromium: { executablePath: () => string }, deps: { exists: (file: string) => boolean, install: () => void, say: (line: string) => void }) => void
  launchRefusal: (error: Error, env?: Record<string, string>) => string
  handsRefusal: (ran: { status: number | null, stdout?: string, stderr?: string }, env?: Record<string, string>) => string
  UsageError: new () => Error
}

interface WorkerRequest {
  url: string
  method: string
  status: number | null
  failed: string | null
}

const { parseArguments, handsConfig, persistentContextOptions, grantOptional, extensionId, workerRequests, ensureChromium, launchRefusal, handsRefusal, UsageError } = await import(pathToFileURL(SCRIPT).href) as BrowserLab

const UNRESOLVABLE = 'http://lab-nowhere.invalid/'
const DROPPED_PATH = '/dropped-by-the-server'

const FIXTURE_EXTENSION = path.resolve(import.meta.dirname, 'fixtures/daemon-run/extension')
const FIXTURE_MANIFEST = JSON.parse(readFileSync(path.join(FIXTURE_EXTENSION, 'manifest.json'), 'utf8')) as Manifest

describe('arguments', () => {
  it('takes the command, its positional and the flags', () => {
    expect(parseArguments(['sw-eval', '1 + 1', '--extension', 'ext', '--headed'])).toMatchObject({ command: 'sw-eval', positionals: ['1 + 1'], extension: 'ext', headed: true })
  })

  it('is headless by default', () => {
    expect(parseArguments(['info', '--extension', 'ext']).headed).toBe(false)
  })

  it.each([
    [[]],
    [['launch']],
    [['info']],
    [['sw-eval', '--extension', 'ext']],
    [['storage', 'disk', '--extension', 'ext']],
    [['logs', '--for', '0', '--extension', 'ext']],
    [['page', 'http://x', '--wait']],
    [['network', '--page', '--extension', 'ext']],
    [['network', 'http://x', '--extension', 'ext']],
    [['info', '--extension', 'ext', '--verbose']],
  ])('refuses %j', (argv) => {
    expect(() => parseArguments(argv)).toThrow(UsageError)
  })

  it('takes the page network opens', () => {
    expect(parseArguments(['network', '--page', 'http://x', '--for', '3000', '--extension', 'ext'])).toMatchObject({ command: 'network', page: 'http://x', listenMs: 3000 })
  })

  it('lets page run without an extension', () => {
    expect(parseArguments(['page', 'http://x']).extension).toBeUndefined()
  })
})

describe('the proxy of the lab browser', () => {
  const PROXY = 'http://proxy.test:3128'

  function launchSites(options: Options): LaunchOptions[] {
    return [
      persistentContextOptions(options, { directory: '/lab/extension' }),
      persistentContextOptions(options, undefined),
      handsConfig('/lab/extension', '/lab', options.headed, options.proxy).browser.launchOptions,
    ]
  }

  it('proxy option reaches every launch site', () => {
    const options = parseArguments(['page', 'http://x', '--proxy', PROXY], {})
    expect(launchSites(options).map(site => site.proxy)).toEqual([{ server: PROXY }, { server: PROXY }, { server: PROXY }])
    expect(launchSites(parseArguments(['page', 'http://x'], {})).map(site => site.proxy)).toEqual([undefined, undefined, undefined])
    expect(() => parseArguments(['page', 'http://x', '--proxy'], {})).toThrow(UsageError)
  })

  it('proxy from the environment is used without the flag, and the flag wins over it', () => {
    const env = { CONSTRUCT_LAB_PROXY: 'http://env.test:8080' }
    expect(parseArguments(['info', '--extension', 'ext'], env).proxy).toBe('http://env.test:8080')
    expect(parseArguments(['info', '--extension', 'ext', '--proxy', PROXY], env).proxy).toBe(PROXY)
    expect(parseArguments(['info', '--extension', 'ext'], {}).proxy).toBeUndefined()
  })
})

describe('the lab copy of the manifest', () => {
  it('moves optional permissions and hosts into the granted ones', () => {
    const lab = grantOptional({ permissions: ['storage'], optional_permissions: ['topSites', 'storage'], host_permissions: ['https://a/*'], optional_host_permissions: ['https://b/*'] })
    expect(lab.manifest).toEqual({ permissions: ['storage', 'topSites'], host_permissions: ['https://a/*', 'https://b/*'] })
    expect(lab.granted).toEqual(['topSites', 'storage', 'https://b/*'])
  })

  it('leaves a manifest without optional permissions as it is', () => {
    expect(grantOptional({ name: 'x', permissions: ['storage'] })).toEqual({ manifest: { name: 'x', permissions: ['storage'] }, granted: [] })
  })
})

describe('the service worker requests', () => {
  it('joins a request with its response or its failure by request id', () => {
    expect(workerRequests([
      { method: 'Network.requestWillBeSent', params: { requestId: '1', request: { url: 'http://a/', method: 'GET' } } },
      { method: 'Network.requestWillBeSent', params: { requestId: '2', request: { url: 'http://b/', method: 'POST' } } },
      { method: 'Network.requestWillBeSent', params: { requestId: '3', request: { url: 'http://c/', method: 'GET' } } },
      { method: 'Network.responseReceived', params: { requestId: '1', response: { status: 204 } } },
      { method: 'Network.loadingFailed', params: { requestId: '2', errorText: 'net::ERR_NAME_NOT_RESOLVED' } },
      { method: 'Network.responseReceived', params: { requestId: '9', response: { status: 200 } } },
    ])).toEqual([
      { url: 'http://a/', method: 'GET', status: 204, failed: null },
      { url: 'http://b/', method: 'POST', status: null, failed: 'net::ERR_NAME_NOT_RESOLVED' },
      { url: 'http://c/', method: 'GET', status: null, failed: null },
    ])
  })
})

describe('the Chromium build the lab needs', () => {
  it('a missing Chromium build is installed and named in one line', () => {
    const said: string[] = []
    let installs = 0
    ensureChromium({ executablePath: () => '/cache/chromium/chrome' }, { exists: () => false, install: () => installs++, say: line => said.push(line) })
    expect(installs).toBe(1)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^[^\n]*playwright-core@\d+\.\d+\.\d+ install chromium$/)
  })

  it('a present Chromium build is left alone', () => {
    const said: string[] = []
    let installs = 0
    ensureChromium({ executablePath: () => '/cache/chromium/chrome' }, { exists: () => true, install: () => installs++, say: line => said.push(line) })
    expect(installs).toBe(0)
    expect(said).toEqual([])
  })
})

describe('a Chromium launch that fails', () => {
  const IN_SANDBOX = { SANDBOX_RUNTIME: '1' }
  const SINGLETON_LINE = 'browserType.launchPersistentContext: Failed to create a ProcessSingleton for your profile directory. This usually means that the profile is already in use by another instance of Chromium.'
  const SINGLETON = new Error(`${SINGLETON_LINE}\nCall log:\n  - [pid=1][err] Failed to create socket directory.`)

  it('inside the sandbox names the sandbox and the bare command, not ProcessSingleton', () => {
    const message = launchRefusal(SINGLETON, IN_SANDBOX)
    expect(message).toContain('inside the sandbox')
    expect(message).toContain('SANDBOX_RUNTIME')
    expect(message).toContain('bare command')
    expect(message).toContain(`node ${path.join(homedir(), '.construct/browser-lab/bin/browser-lab.mjs')}`)
    expect(message).not.toContain('ProcessSingleton')
  })

  it('inside the sandbox names the sandbox for hands too, whichever stream carried the failure', () => {
    for (const ran of [{ status: 1, stdout: SINGLETON_LINE }, { status: 1, stderr: SINGLETON_LINE }]) {
      const message = handsRefusal(ran, IN_SANDBOX)
      expect(message).toContain('inside the sandbox')
      expect(message).not.toContain('ProcessSingleton')
    }
  })

  it('outside the sandbox keeps the line of the browser', () => {
    expect(launchRefusal(SINGLETON, {})).toBe(`Chrome for Testing could not be launched: ${SINGLETON_LINE}`)
    expect(handsRefusal({ status: 1, stderr: SINGLETON_LINE }, {})).toContain(SINGLETON_LINE)
  })

  it('inside the sandbox blames it only for the failure the sandbox causes', () => {
    expect(launchRefusal(new Error('some other failure'), IN_SANDBOX)).toBe('Chrome for Testing could not be launched: some other failure')
    expect(launchRefusal(new Error('Executable doesn\'t exist at /x'), IN_SANDBOX)).toContain('is not installed')
  })
})

describe('the profile argument', () => {
  it('takes the directory the profile is kept in', () => {
    expect(parseArguments(['info', '--extension', 'ext', '--profile', 'dir']).profile).toBe('dir')
    expect(parseArguments(['info', '--extension', 'ext']).profile).toBeUndefined()
  })

  it('refuses a profile without a directory', () => {
    expect(() => parseArguments(['info', '--extension', 'ext', '--profile'])).toThrow(UsageError)
  })
})

describe('the unpacked extension id', () => {
  it('is the first 32 hex digits of the path digest written in a to p', () => {
    expect(extensionId({}, '/tmp/ext')).toMatch(/^[a-p]{32}$/)
    expect(extensionId({}, '/tmp/ext')).not.toBe(extensionId({}, '/tmp/other'))
  })

  it('comes from the key when the manifest carries one', () => {
    expect(extensionId({ key: 'AAAA' }, '/tmp/ext')).toBe(extensionId({ key: 'AAAA' }, '/tmp/other'))
  })
})

interface LabRun {
  status: number | null
  json: Record<string, unknown>
  stderr: string
  stdout: string
}

describe.runIf(BROWSER_LAB_RUNS)('the browser lab against an unpacked extension', { concurrent: true }, () => {
  let workspace: string
  let extension: string
  let server: Server
  let origin: string

  beforeAll(async () => {
    workspace = mkdtempSync(path.join(tmpdir(), 'browser-lab-test-'))
    extension = path.join(workspace, 'extension')
    cpSync(FIXTURE_EXTENSION, extension, { recursive: true })
    server = createServer((_request, response) => {
      if (_request.url === DROPPED_PATH) {
        _request.socket.destroy()
        return
      }
      response.setHeader('content-type', 'text/html')
      response.setHeader('set-cookie', 'lab-login=by-hand; Max-Age=3600; Path=/')
      response.end(`<title>Served</title><meta name="lab-fetch" content="${origin}${DROPPED_PATH}"><script>console.log('lab-page says'); console.warn('lab-page warns')</script><p>served body</p><p>cookie:${_request.headers.cookie ?? ''}</p>`)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(workspace, { recursive: true, force: true })
  })

  async function lab(...argv: string[]): Promise<LabRun> {
    return labIn({}, ...argv)
  }

  async function labIn(env: Record<string, string>, ...argv: string[]): Promise<LabRun> {
    return spawnLab(env, [...argv, '--extension', extension], BROWSER_RUN_MS - 5000)
  }

  async function hands(profile: string, ...cliArguments: string[]): Promise<LabRun> {
    return spawnLab({}, ['hands', '--extension', extension, '--profile', profile, '--', ...cliArguments], HANDS_RUN_MS - 5000)
  }

  async function spawnLab(env: Record<string, string>, argv: string[], timeout: number): Promise<LabRun> {
    const child = spawn(process.execPath, [SCRIPT, ...argv], { timeout, env: { ...process.env, ...env } })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    const status = await new Promise<number | null>(resolve => child.once('close', resolve))
    return { status, json: stdout.trim() === '' ? {} : JSON.parse(stdout) as Record<string, unknown>, stderr, stdout }
  }

  it('loads an unpacked extension headless', async () => {
    const run = await lab('info')
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.json).toMatchObject({ name: 'Lab Fixture', version: '1.2.3', manifestVersion: 3, granted: ['topSites'] })
    expect(run.json.serviceWorker).toBe(`chrome-extension://${run.json.id as string}/sw.js`)
  }, BROWSER_RUN_MS)

  it('evaluates in the service worker', async () => {
    const run = await lab('sw-eval', 'chrome.runtime.getManifest().name + " " + chrome.runtime.id')
    expect(run.status).toBe(0)
    expect(run.json.result).toBe(`Lab Fixture ${run.json.id as string}`)
  }, BROWSER_RUN_MS)

  it('optional permissions need no prompt', async () => {
    const run = await lab('sw-eval', 'chrome.permissions.contains({ permissions: [\'topSites\'] }).then(async held => ({ held, sites: Array.isArray(await chrome.topSites.get()) }))')
    expect(run.status).toBe(0)
    expect(run.json.result).toEqual({ held: true, sites: true })
  }, BROWSER_RUN_MS)

  it('reads extension storage', async () => {
    const run = await lab('storage', 'local')
    expect(run.json).toMatchObject({ area: 'local', items: { seeded: 'yes' } })
  }, BROWSER_RUN_MS)

  it('collects the service worker console and uncaught errors', async () => {
    const run = await lab('logs', '--for', '3000', '--eval', 'console.log(\'lab says\', 2); setTimeout(() => { throw new Error(\'lab boom\') })')
    expect(run.status).toBe(0)
    expect(run.json.console).toContainEqual({ level: 'log', text: 'lab says 2' })
    expect(run.json.errors).toContainEqual('Error: lab boom')
  }, BROWSER_RUN_MS)

  it('network sees the service worker request a page visit triggers', async () => {
    const run = await lab('network', '--page', `${origin}/covered/`, '--for', '3000')
    expect(run.status).toBe(0)
    expect(run.json.page).toMatchObject({ url: `${origin}/covered/`, status: 200, title: 'Served' })
    expect(run.json.requests).toContainEqual({ url: `${origin}/api/ok`, method: 'GET', status: 200, failed: null })
  }, BROWSER_RUN_MS)

  it('network names a failed service worker request', async () => {
    const run = await lab('network', '--page', `${origin}/covered/`, '--for', '3000')
    expect(run.status).toBe(0)
    expect(run.json.requests).toContainEqual({ url: `${origin}${DROPPED_PATH}`, method: 'GET', status: null, failed: expect.stringMatching(/^net::ERR_/) as string })
  }, BROWSER_RUN_MS)

  it('network without a page lists what the evaluated expression fetched', async () => {
    const run = await lab('network', '--eval', `fetch('${UNRESOLVABLE}').catch(() => {})`, '--for', '2000')
    expect(run.status).toBe(0)
    expect(run.json).not.toHaveProperty('page')
    expect((run.json.requests as WorkerRequest[]).map(request => request.url)).toContain(UNRESOLVABLE)
  }, BROWSER_RUN_MS)

  it.for<[string, string, string]>([
    ['popup', 'Lab Popup', 'popup body'],
    ['options', 'Lab Options', 'options body'],
  ])('opens the %s page the manifest declares', { timeout: BROWSER_RUN_MS }, async ([command, title, text]) => {
    const run = await lab(command)
    expect(run.json).toMatchObject({ status: 200, title, text, errors: [] })
  })

  it('sees the content script on a page it matches', async () => {
    const run = await lab('page', `${origin}/covered/`, '--wait', 'html[data-lab="on"]')
    expect(run.status).toBe(0)
    expect(run.json).toMatchObject({ title: 'Served', contentScripts: ['Lab Fixture'], injected: true })
  }, BROWSER_RUN_MS)

  it('exits 1 on a page no content script matches', async () => {
    const run = await lab('page', `${origin}/elsewhere/`)
    expect(run.status).toBe(1)
    expect(run.json).toMatchObject({ title: 'Served', contentScripts: [], injected: false })
  }, BROWSER_RUN_MS)

  it('a profile keeps cookies and extension storage across two runs', async () => {
    const profile = path.join(workspace, 'kept-profile')
    const first = await lab('info', '--profile', profile)
    expect(first.status).toBe(0)
    await lab('sw-eval', 'chrome.storage.local.set({ kept: \'across\' })', '--profile', profile)
    const visited = await lab('page', `${origin}/covered/`, '--profile', profile)
    expect(visited.json.text).not.toContain('lab-login=by-hand')
    const second = await lab('page', `${origin}/covered/`, '--profile', profile)
    expect(second.json.text).toContain('cookie:lab-login=by-hand')
    const storage = await lab('storage', 'local', '--profile', profile)
    expect(storage.json).toMatchObject({ id: first.json.id, items: { seeded: 'yes', kept: 'across' } })
  }, BROWSER_RUN_MS * 2)

  it('without a profile the run leaves no profile behind', async () => {
    const temporary = mkdtempSync(path.join(tmpdir(), 'browser-lab-tmp-'))
    try {
      const run = await labIn({ TMPDIR: temporary }, 'info')
      expect(run.status).toBe(0)
      expect(readdirSync(temporary).filter(name => name.startsWith('browser-lab-'))).toEqual([])
    }
    finally {
      rmSync(temporary, { recursive: true, force: true })
    }
  }, BROWSER_RUN_MS)

  it('page sees a console.log of the content script and of the page, of every level, filtered by a prefix', async () => {
    const all = await lab('page', `${origin}/covered/`, '--wait', 'html[data-lab="on"]')
    expect(all.json.console).toContainEqual(expect.objectContaining({ level: 'log', text: 'lab-cs content script', world: 'content-script' }))
    expect(all.json.console).toContainEqual(expect.objectContaining({ level: 'log', text: 'lab-page says', world: 'page' }))
    expect(all.json.console).toContainEqual(expect.objectContaining({ level: 'warning', text: 'lab-page warns', world: 'page' }))
    const prefixed = await lab('page', `${origin}/covered/`, '--wait', 'html[data-lab="on"]', '--prefix', 'lab-cs')
    expect(prefixed.json.console).toEqual([expect.objectContaining({ level: 'log', text: 'lab-cs content script', world: 'content-script' })])
  }, BROWSER_RUN_MS)

  it('a route file replaces the page response', async () => {
    const routed = path.join(workspace, 'routed.html')
    writeFileSync(routed, '<title>Routed</title><p>routed body</p>')
    const run = await lab('page', `${origin}/covered/`, '--route', '**/covered/', routed, '--for', '1')
    expect(run.status).toBe(0)
    expect(run.json).toMatchObject({ title: 'Routed', text: 'routed body' })
  }, BROWSER_RUN_MS)

  it('a routed page is read after the settle window, with the late console line and its time', async () => {
    const routed = path.join(workspace, 'settling.html')
    writeFileSync(routed, '<title>Settling</title><script>console.log(\'check first\'); setTimeout(() => { console.log(\'check second\'); document.title = \'Settled\' }, 500)</script>')
    const run = await lab('page', `${origin}/covered/`, '--route', '**/covered/', routed, '--prefix', 'check', '--for', '2000')
    const heard = run.json.console as { text: string, at: string }[]
    expect(heard.map(line => line.text)).toEqual(['check first', 'check second'])
    expect(Date.parse(heard[1]!.at) - Date.parse(heard[0]!.at)).toBeGreaterThanOrEqual(400)
    expect(run.json).toMatchObject({ title: 'Settled', listenedMs: 2000 })
  }, BROWSER_RUN_MS)

  it('a route file answers a request of the service worker', async () => {
    const routed = path.join(workspace, 'routed-config.json')
    writeFileSync(routed, '{"label":"routed"}')
    const run = await lab('sw-eval', `fetch('${UNRESOLVABLE}config').then(answer => answer.json())`, '--route', `${UNRESOLVABLE}config`, routed)
    expect(run.status).toBe(0)
    expect(run.json.result).toEqual({ label: 'routed' })
  }, BROWSER_RUN_MS)

  it('--shot writes a screenshot of the page', async () => {
    const shot = path.join(workspace, 'page.png')
    const run = await lab('page', `${origin}/elsewhere/`, '--shot', shot)
    expect(run.json.shot).toBe(shot)
    expect(readFileSync(shot).subarray(1, 4).toString()).toBe('PNG')
  }, BROWSER_RUN_MS)

  it('two copies of one base profile open in parallel', async () => {
    const base = path.join(workspace, 'base-profile')
    expect((await lab('info', '--profile', base)).status).toBe(0)
    const copies = await Promise.all([
      lab('page', `${origin}/covered/`, '--wait', 'html[data-lab="on"]', '--profile-from', base),
      lab('page', `${origin}/covered/`, '--wait', 'html[data-lab="on"]', '--profile-from', base),
    ])
    expect(copies.map(copy => copy.status)).toEqual([0, 0])
    expect(copies.map(copy => copy.json.injected)).toEqual([true, true])
  }, BROWSER_RUN_MS * 2)

  it('hands on @playwright/cli 0.1.17 really start Chromium with the unpacked extension loaded', async () => {
    const profile = path.join(workspace, 'hands-profile')
    try {
      const opened = await hands(profile, 'open', `${origin}/covered/`)
      expect(opened.stderr).not.toContain('could not observe')
      expect(opened.status).toBe(0)
      const seen = await hands(profile, 'eval', '() => document.documentElement.dataset.lab')
      expect(String(seen.json.output), `hands eval exit ${String(seen.status)}\nstdout: ${seen.stdout}\nstderr: ${seen.stderr}`).toContain('"on"')
    }
    finally {
      await hands(profile, 'close')
    }
  }, HANDS_RUN_MS)

  it('page opens at the viewport and the color scheme given and presses the keys', async () => {
    const routed = path.join(workspace, 'measured.html')
    writeFileSync(routed, '<html><head><title>Measured</title><script>document.title = innerWidth + \'x\' + innerHeight + \' \' + (matchMedia(\'(prefers-color-scheme: dark)\').matches ? \'dark\' : \'light\'); addEventListener(\'keydown\', event => { document.body.textContent += event.key })</script></head><body></body></html>')
    const run = await lab('page', `${origin}/elsewhere/`, '--route', '**/elsewhere/', routed, '--for', '1', '--viewport', '375x667', '--color-scheme', 'dark', '--press', 'a b')
    expect(run.json).toMatchObject({ title: '375x667 dark', text: 'ab', viewport: { width: 375, height: 667 }, colorScheme: 'dark', press: ['a', 'b'] })
  }, BROWSER_RUN_MS)

  it('hands open a plain site with no extension', async () => {
    const profile = path.join(workspace, 'plain-hands-profile')
    const plainHands = (...cliArguments: string[]): Promise<LabRun> => spawnLab({}, ['hands', '--profile', profile, '--', '-s', 'plain-site', ...cliArguments], HANDS_RUN_MS - 5000)
    try {
      const opened = await plainHands('open', `${origin}/elsewhere/`)
      expect(opened.stderr).not.toContain('could not observe')
      expect(opened.status).toBe(0)
      const seen = await plainHands('eval', '() => document.title')
      expect(String(seen.json.output)).toContain('Served')
    }
    finally {
      await plainHands('close')
    }
  }, HANDS_RUN_MS)

  it('leaves the extension directory it was given untouched', () => {
    expect(JSON.parse(readFileSync(path.join(extension, 'manifest.json'), 'utf8'))).toEqual(FIXTURE_MANIFEST)
  })
})
