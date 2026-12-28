import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts/construct/browser-lab.mjs')
const PUBLIC_REGISTRY = 'https://registry.npmjs.org/'

interface Options {
  command: string
  positionals: string[]
  route: { pattern: string, file: string }[]
  prefix: string | undefined
  shot: string | undefined
  profile: string | undefined
  profileFrom: string | undefined
}

interface HandsConfig {
  browser: { userDataDir: string, launchOptions: { args: string[], headless: boolean } }
}

interface Journal {
  requests: { method: string, url: string, status: number | null, failed: string | null, body: string | null }[]
  dialogs: { dialog: string, message: string }[]
}

interface BrowserLab {
  parseArguments: (argv: string[]) => Options
  handsArguments: (config: string, positionals: string[]) => string[]
  handsRefusal: (ran: { status: number | null, stdout?: string, stderr?: string, error?: Error }) => string
  handsConfig: (extensionDirectory: string, profile: string, headed: boolean) => HandsConfig
  npxEnvironment: (base?: Record<string, string>) => Record<string, string>
  pageScriptText: (journal: string, testData: string[]) => string
  readJournal: (file: string) => Journal
  PLAYWRIGHT_CORE: string
  PLAYWRIGHT_CLI: string
  UsageError: new () => Error
}

const { parseArguments, handsArguments, handsRefusal, handsConfig, npxEnvironment, pageScriptText, readJournal, PLAYWRIGHT_CORE, PLAYWRIGHT_CLI, UsageError } = await import(pathToFileURL(SCRIPT).href) as BrowserLab
const source = readFileSync(SCRIPT, 'utf8')

describe('the page arguments of the lab', () => {
  it('takes --prefix and --shot', () => {
    expect(parseArguments(['page', 'http://x', '--prefix', '[ext]', '--shot', 'out.png'])).toMatchObject({ prefix: '[ext]', shot: 'out.png' })
  })

  it('takes --route twice, each with a glob and a file', () => {
    expect(parseArguments(['page', 'http://x', '--route', '**/a.js', 'a.js', '--route', '**/b.css', 'b.css']).route).toEqual([
      { pattern: '**/a.js', file: 'a.js' },
      { pattern: '**/b.css', file: 'b.css' },
    ])
  })

  it.each([
    [['page', 'http://x', '--route', '**/a.js']],
    [['page', 'http://x', '--route', '**/a.js', '--shot']],
    [['page', 'http://x', '--prefix']],
    [['info', '--extension', 'ext', '--shot', 'out.png']],
    [['info', '--extension', 'ext', '--prefix', 'x']],
  ])('refuses %j', (argv) => {
    expect(() => parseArguments(argv)).toThrow(UsageError)
  })

  it('takes --profile-from and refuses it together with --profile', () => {
    expect(parseArguments(['page', 'http://x', '--profile-from', 'base']).profileFrom).toBe('base')
    expect(() => parseArguments(['page', 'http://x', '--profile-from', 'base', '--profile', 'kept'])).toThrow(UsageError)
  })
})

describe('hands', () => {
  it('takes everything after -- as the arguments of the playwright cli', () => {
    expect(parseArguments(['hands', '--extension', 'ext', '--profile', 'dir', '--', 'snapshot', '--depth=2'])).toMatchObject({ command: 'hands', positionals: ['snapshot', '--depth=2'], profile: 'dir' })
  })

  it.each([
    [['hands', '--extension', 'ext', '--profile', 'dir']],
    [['hands', '--extension', 'ext', '--', 'open']],
    [['hands', '--', 'open']],
  ])('refuses %j', (argv) => {
    expect(() => parseArguments(argv)).toThrow(UsageError)
  })

  it('takes --digest and --test-data more than once', () => {
    expect(parseArguments(['hands', '--profile', 'dir', '--evidence', 'out', '--digest', '#a', '--digest', '.b', '--test-data', 'one', '--test-data', 'two', '--', '-s', 'x', 'open'])).toMatchObject({ digest: ['#a', '.b'], testData: ['one', 'two'] })
  })

  it.each([
    ['--digest and --test-data belong to hands with --evidence', ['hands', '--profile', 'dir', '--digest', '#a', '--', 'snapshot']],
    ['--digest and --test-data belong to hands with --evidence', ['hands', '--profile', 'dir', '--test-data', 'one', '--', 'open']],
    ['--digest and --test-data belong to hands with --evidence', ['page', 'http://x', '--digest', '#a']],
    ['--test-data belongs to hands … -- open', ['hands', '--profile', 'dir', '--evidence', 'out', '--test-data', 'one', '--', 'snapshot']],
  ])('says "%s" to %j', (message, argv) => {
    expect(() => parseArguments(argv)).toThrow(UsageError)
    expect(() => parseArguments(argv)).toThrow(message)
  })

  it('hands works for a plain site without an extension', () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'browser-lab-plain-hands-')))
    try {
      const modules = path.join(root, '.construct/browser-lab/npm-cache/_npx/cached/node_modules')
      const recorded = path.join(root, 'config-seen.json')
      mkdirSync(path.join(modules, '@playwright/cli'), { recursive: true })
      mkdirSync(path.join(modules, '.bin'))
      writeFileSync(path.join(modules, '@playwright/cli/package.json'), JSON.stringify({ version: PLAYWRIGHT_CLI.split('@').at(-1) }))
      writeFileSync(path.join(modules, '.bin/playwright-cli'), [
        '#!/usr/bin/env node',
        'const fs = require(\'node:fs\')',
        'const args = process.argv.slice(2)',
        `if (args[0] === '--config') fs.copyFileSync(args[1], ${JSON.stringify(recorded)})`,
        'console.log(args.join(\' \'))',
        '',
      ].join('\n'), { mode: 0o755 })
      const ran = spawnSync(process.execPath, [SCRIPT, 'hands', '--profile', path.join(root, 'profile'), '--', 'open', 'http://plain.invalid/'], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root } })
      expect(ran.stderr).not.toContain('could not observe')
      expect(ran.status).toBe(0)
      const result = JSON.parse(ran.stdout) as Record<string, unknown>
      expect(result).not.toHaveProperty('id')
      expect(result.args).toEqual(['open', 'http://plain.invalid/'])
      expect(result.output).toContain('open http://plain.invalid/')
      const config = JSON.parse(readFileSync(recorded, 'utf8')) as HandsConfig
      expect(config.browser.userDataDir).toBe(path.join(root, 'profile'))
      expect(config.browser.launchOptions.args).toEqual([])
      expect(existsSync(path.join(root, 'profile', 'extension'))).toBe(false)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('the generated config loads the lab copy of the extension and the profile directory', () => {
    const config = handsConfig('/profile/extension', '/profile', false)
    expect(config.browser.userDataDir).toBe('/profile')
    expect(config.browser.launchOptions.args).toContain('--load-extension=/profile/extension')
    expect(config.browser.launchOptions.args).toContain('--disable-extensions-except=/profile/extension')
    expect(config.browser.launchOptions.headless).toBe(true)
  })
})

interface SentRequest {
  method?: string
  url: string
  body?: string
  form?: boolean
  opens?: boolean
  fails?: boolean
}

function never(what: string): () => never {
  return () => {
    throw new Error(`the page script read ${what}`)
  }
}

function sentRequest({ method = 'GET', url, body, form = false, opens = false, fails = false }: SentRequest) {
  return {
    url: () => url,
    method: () => method,
    postData: () => body ?? null,
    postDataJSON: () => form ? Object.fromEntries(new URLSearchParams(body)) : JSON.parse(body ?? 'null') as unknown,
    isNavigationRequest: () => opens,
    frame: () => ({ parentFrame: () => null }),
    existingResponse: () => fails ? null : { status: () => 200 },
    failure: () => fails ? { errorText: 'net::ERR_ABORTED' } : null,
    headers: never('headers'),
    allHeaders: never('headers'),
    headersArray: never('headers'),
    headerValue: never('a header'),
  }
}

type Sent = ReturnType<typeof sentRequest>

async function journalled(testData: string[], earlier: Sent[], drive: (tab: { at: (url: string) => void, emit: (event: string, value: unknown) => void, answer: (request: Sent, status: number) => void }) => void): Promise<{ journal: Journal, text: string }> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'browser-lab-journal-')))
  try {
    const file = path.join(root, 'journal.jsonl')
    const script = path.join(root, 'page.cjs')
    writeFileSync(script, pageScriptText(file, testData))
    const listeners = new Map<string, (value: unknown) => void>()
    let current = 'about:blank'
    const page = {
      url: () => current,
      on: (event: string, listener: (value: unknown) => void) => listeners.set(event, listener),
      requests: async () => earlier,
      context: never('the context, where the cookies are'),
    }
    const loaded = await import(pathToFileURL(script).href) as { default: { default: (tab: { page: typeof page }) => Promise<void> } }
    await loaded.default.default({ page })
    const emit = (event: string, value: unknown): void => listeners.get(event)?.(value)
    drive({
      at: (url) => { current = url },
      emit,
      answer: (request, status) => emit('response', { request: () => request, status: () => status, headers: never('headers'), allHeaders: never('headers') }),
    })
    return { journal: readJournal(file), text: existsSync(file) ? readFileSync(file, 'utf8') : '' }
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('the network journal of a hands session', () => {
  it('the page script keeps a form POST and the page after its redirect in one journal', async () => {
    const post = sentRequest({ method: 'POST', url: 'http://shop.test/order', body: 'item=lamp&note=for+tests', form: true, opens: true })
    const after = sentRequest({ url: 'http://shop.test/thanks?order=17', opens: true })

    const { journal } = await journalled(['tests'], [], ({ at, emit, answer }) => {
      at('http://shop.test/cart')
      emit('request', post)
      answer(post, 302)
      emit('request', after)
      at('http://shop.test/thanks?order=17')
      answer(after, 200)
      emit('dialog', { type: () => 'alert', message: () => 'Thank you' })
    })

    expect(journal.requests).toMatchObject([
      { method: 'POST', url: 'http://shop.test/order', status: 302, failed: null, body: 'item=<4 chars>&note=for tests' },
      { method: 'GET', url: 'http://shop.test/thanks?order=<2 chars>', status: 200, failed: null, body: null },
    ])
    expect(journal.dialogs).toMatchObject([{ dialog: 'alert', message: 'Thank you' }])
  })

  it('the journal holds no header, no cookie and no value that is not test data', async () => {
    const secret = 'hunter2-secret'
    const multipart = ['--b', 'Content-Disposition: form-data; name="pin"', '', secret, '--b', 'Content-Disposition: form-data; name="file"; filename="a.txt"', 'Content-Type: text/plain', '', secret, '--b--', ''].join('\r\n')
    const bodies: [Partial<SentRequest>, string][] = [
      [{ body: `user=shown-user&password=${secret}`, form: true }, 'user=shown-user&password=<14 chars>'],
      [{ body: JSON.stringify({ login: { user: 'shown-user', keys: [secret, 7] } }) }, '{"login":{"user":"shown-user","keys":["<14 chars>","<1 chars>"]}}'],
      [{ body: multipart }, 'pin=<14 chars>&file=<14 chars>'],
      [{ body: `raw ${secret}` }, '<18 chars>'],
      [{ body: secret, form: true }, '<14 chars>'],
      [{ body: `a=${secret}` }, '<16 chars>'],
    ]

    const { journal, text } = await journalled(['shown'], [], ({ at, emit }) => {
      at('http://shop.test/login')
      for (const [sent] of bodies)
        emit('request', sentRequest({ method: 'POST', url: `http://someone:${secret}@shop.test/login?token=${secret}&${secret}&shown#${secret}`, ...sent }))
    })

    expect(journal.requests.map(request => request.body)).toEqual(bodies.map(([, kept]) => kept))
    expect(new Set(journal.requests.map(request => request.url))).toEqual(new Set(['http://shop.test/login?token=<14 chars>&<14 chars>&shown']))
    expect(text).not.toContain(secret)
  })

  it('keeps the requests to the host of the opened page only, and a page opened on another host', async () => {
    const { journal } = await journalled([], [], ({ at, emit }) => {
      at('http://shop.test/')
      emit('request', sentRequest({ url: 'http://shop.test/api' }))
      emit('request', sentRequest({ url: 'http://ads.test/pixel' }))
      emit('request', sentRequest({ url: 'data:text/plain,x' }))
      emit('request', sentRequest({ url: 'http://pay.test/form', opens: true }))
    })

    expect(journal.requests.map(request => request.url)).toEqual(['http://shop.test/api', 'http://pay.test/form'])
  })

  it('keeps a request sent before the page script ran, and names the failure of one that failed', async () => {
    const first = sentRequest({ url: 'http://shop.test/', opens: true })
    const failedBefore = sentRequest({ url: 'http://shop.test/gone', opens: true, fails: true })
    const failing = sentRequest({ url: 'http://shop.test/slow', fails: true })

    const { journal } = await journalled([], [first, failedBefore], ({ at, emit }) => {
      at('http://shop.test/')
      emit('request', failing)
      emit('requestfailed', failing)
    })

    expect(journal.requests).toMatchObject([
      { url: 'http://shop.test/', status: 200, failed: null },
      { url: 'http://shop.test/gone', status: null, failed: 'net::ERR_ABORTED' },
      { url: 'http://shop.test/slow', status: null, failed: 'net::ERR_ABORTED' },
    ])
  })

  it('cuts a long body at the limit', async () => {
    const { journal } = await journalled(['x'], [], ({ at, emit }) => {
      at('http://shop.test/')
      emit('request', sentRequest({ method: 'POST', url: 'http://shop.test/api', body: JSON.stringify('x'.repeat(5000)) }))
    })

    expect(journal.requests[0]?.body).toHaveLength(2000)
  })
})

describe('a refused hands run', () => {
  it('names the exit code and the last five lines of stdout and stderr', () => {
    const stdout = 'The browser \'default\' is not open, please run open first\n\n  playwright-cli open [params]'
    const stderr = ['1', '2', '3', '4', '5', '6'].join('\n')
    const message = handsRefusal({ status: 1, stdout, stderr })
    expect(message).toContain('exit 1')
    expect(message).toContain('The browser \'default\' is not open, please run open first |  | ')
    expect(message).toContain('stderr: 2 | 3 | 4 | 5 | 6')
    expect(message).not.toContain('1 | 2')
  })

  it('names a spawn error', () => {
    expect(handsRefusal({ status: null, error: new Error('spawn ENOENT') })).toBe('hands failed: spawn ENOENT')
  })
})

describe('the npx registry', () => {
  it('every npx environment names the public registry whatever the environment says', () => {
    expect(npxEnvironment({ npm_config_registry: 'https://private.example/' }).npm_config_registry).toBe(PUBLIC_REGISTRY)
  })

  it('the script spawns no npx, and its tools run in one place, with that environment', () => {
    expect(source).not.toMatch(/spawnSync\('npx'/)
    expect(source).toMatch(/function runTool\(binary, args, options\) \{\s+return spawnSync\(process\.execPath, \[binary, \.\.\.args\], \{ \.\.\.options, env: npxEnvironment\(\) \}\)/)
  })
})

describe('which hands subcommands take --config', () => {
  it('open gets --config <file> before the positionals', () => {
    expect(handsArguments('/p/hands.config.json', ['open', 'http://x'])).toEqual(['--config', '/p/hands.config.json', 'open', 'http://x'])
  })

  it('eval and close get the positionals alone', () => {
    expect(handsArguments('/p/hands.config.json', ['eval', '() => 1'])).toEqual(['eval', '() => 1'])
    expect(handsArguments('/p/hands.config.json', ['close'])).toEqual(['close'])
  })
})

describe('the npx cache and the pinned builds', () => {
  it('every npx environment carries an npm_config_cache under ~/.construct, set inside the script', () => {
    const cache = npxEnvironment({ npm_config_cache: '/root-owned/.npm' }).npm_config_cache
    expect(cache).toBeDefined()
    expect(path.relative(path.join(os.homedir(), '.construct'), cache as string).startsWith('..')).toBe(false)
  })

  it('hands pin @playwright/cli@0.1.17 and the lab playwright-core@1.62.1', () => {
    expect(PLAYWRIGHT_CLI).toBe('@playwright/cli@0.1.17')
    expect(PLAYWRIGHT_CORE).toBe('playwright-core@1.62.1')
  })
})
