import type { GhSpawned } from '../../ports/gh-account.js'
import type { KeepAliveParts, LaunchctlRun } from '../../supervisor/launchd/install-process.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { agentLabel, GH_ACCOUNT_VARIABLE, LAUNCH_AGENTS, OWNER_AGENT, OWNER_AGENT_FILE } from '../../core/layout/bus-path.js'
import { treePullRequestsOf } from '../../core/repositories/tree-pull-request-repository.js'
import { claudeResume } from '../../nodes/launch/tree-pr-process.js'
import { accountToken } from '../../ports/gh-account.js'
import { GhBudgetWindow, InMemoryGh, writesToGitHub } from '../../ports/gh.js'
import { GitTimedOut, processGit } from '../../ports/git.js'
import { ghStatusPublisher, REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'
import { ghApi, ghApiPost } from '../../ports/github.js'
import { BUS_FLAG, stampedOtherwise } from '../../supervisor/bg.js'
import { accountChoiceOf, accountInPlist, chooseAccount, installKeepAlive, NO_ACCOUNT, recallAccount, renderAgent, withAccountInPlist } from '../../supervisor/launchd/install-process.js'
import { busOnFakeStore, treePrBusOnFakeStore } from '../bus/bus-fake.js'
import { claudeClient } from '../client/claude-client.js'

const CHECKOUT = path.resolve(import.meta.dirname, '../../..')
const INSTALLED = '/installed/package'
const UID = 501
const DOMAIN = `gui/${UID}`
const CHOSEN = 'octo-owner'
const ACTIVE = 'work-account'
const STATUS = { commit: 'abc1234', state: 'success', context: REVIEW_STATUS_CONTEXT, description: 'review verdict pass' } as const
const NOT_FOUND: GhSpawned = { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }
const NO_TOKEN: GhSpawned = { status: 1, stdout: '', stderr: 'no oauth token found' }
const POINTS_TO_THE_FLAG = 'construct-factory --gh-account <login>'

let root: string
let home: string
let attached: string
let launchctl: string[][]

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gh-account-'))
  home = path.join(root, 'home')
  attached = path.join(root, 'shop')
  mkdirSync(attached)
  mkdirSync(path.join(home, LAUNCH_AGENTS), { recursive: true })
  launchctl = []
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function partsOf(overrides: Partial<KeepAliveParts> = {}): KeepAliveParts {
  const busDir = path.join(home, '.construct', 'bus')
  return {
    platform: 'darwin',
    home,
    uid: UID,
    path: '/usr/bin:/bin',
    busDb: path.join(home, '.construct', 'bus.db'),
    busDir,
    env: {},
    launchctl: (args): LaunchctlRun => {
      launchctl.push(args)
      return { status: 0, stderr: '' }
    },
    ...overrides,
  }
}

const ownerPlist = (): string => path.join(home, LAUNCH_AGENTS, `${OWNER_AGENT}.plist`)
const attachedPlist = (): string => path.join(home, LAUNCH_AGENTS, `${agentLabel(attached)}.plist`)

function installOwnerAgent(): string {
  const text = renderAgent(readFileSync(path.join(CHECKOUT, OWNER_AGENT_FILE), 'utf8'), { factoryDir: CHECKOUT, tokenSource: 'gh auth token', startedMark: '/mark' })
  writeFileSync(ownerPlist(), text)
  return text
}

function environmentOfTheStart(repository: string, env: NodeJS.ProcessEnv = {}): { env: NodeJS.ProcessEnv, printed: string } {
  const parts = partsOf({ env })
  const printed = recallAccount(repository, parts)
  expect(installKeepAlive(repository, INSTALLED, parts).exitCode).toBe(0)
  return { env, printed }
}

function ghHolding(...accounts: string[]): InMemoryGh {
  return new InMemoryGh((args) => {
    if (args[0] !== 'auth')
      return '{}'
    return accounts.includes(args[3]!) ? `token-of-${args[3]}\n` : NO_TOKEN
  })
}

describe('the account the owner chose for the factory', () => {
  it('in the owner checkout a status is written with the token of the account chosen by the flag while another account is active', () => {
    installOwnerAgent()
    const chosen = chooseAccount(CHECKOUT, null, CHOSEN, partsOf())
    expect(chosen.exitCode, chosen.stderr.join('\n')).toBe(0)
    expect(launchctl).toEqual([['enable', `${DOMAIN}/${OWNER_AGENT}`], ['bootout', `${DOMAIN}/${OWNER_AGENT}`], ['bootstrap', DOMAIN, ownerPlist()]])

    const { env, printed } = environmentOfTheStart(CHECKOUT, { GH_TOKEN: `token-of-${ACTIVE}` })
    const gh = ghHolding(CHOSEN, ACTIVE)
    ghStatusPublisher(CHECKOUT, gh.port({ environment: env }))(STATUS)

    const post = gh.calls.find(call => call.args.includes('POST'))!
    expect(post.options.env?.GH_TOKEN).toBe(`token-of-${CHOSEN}`)
    expect(printed).toContain(`under the chosen gh account ${CHOSEN}`)
  })

  it('without the flag an attached repository records no account and writes under the active one', () => {
    mkdirSync(path.join(attached, '.git'))
    writeFileSync(path.join(attached, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:acme/shop.git\n')
    const { env, printed } = environmentOfTheStart(attached)
    const gh = ghHolding(ACTIVE)
    ghStatusPublisher(attached, gh.port({ environment: env }))(STATUS)

    expect(readFileSync(attachedPlist(), 'utf8')).not.toContain(GH_ACCOUNT_VARIABLE)
    expect(env[GH_ACCOUNT_VARIABLE]).toBeUndefined()
    expect(gh.calls.map(call => call.options.env)).toEqual([undefined])
    expect(printed).toContain('under the active gh account')
    expect(printed).toContain(POINTS_TO_THE_FLAG)
  })

  it('a chosen account gh holds no token of fails with a line that names the account', () => {
    const gh = ghHolding(ACTIVE)
    const port = gh.port({ environment: { [GH_ACCOUNT_VARIABLE]: CHOSEN } })
    const line = `gh holds no token of ${CHOSEN}; gh auth login as ${CHOSEN}`

    expect(() => ghStatusPublisher(CHECKOUT, port)(STATUS)).toThrow(line)
    expect(ghApiPost('.', port)('repos/o/r/statuses/abc', {}).body).toEqual({ message: `gh api repos/o/r/statuses/abc: ${line}` })
    expect(gh.calls.every(call => call.args[0] === 'auth')).toBe(true)
  })

  it('a gh that did not run is not reported as a missing token', () => {
    const failed = accountToken(CHOSEN, { spawn: () => ({ status: null, stdout: '', stderr: '', error: new Error('spawnSync gh ENOENT') }) })
    expect(failed).toMatchObject({ kind: 'failed', reason: `gh could not be asked for the token of ${CHOSEN}: spawnSync gh ENOENT` })
  })
})

describe('a write GitHub answers with 404', () => {
  const refusing = (login: GhSpawned | string): InMemoryGh => new InMemoryGh((args) => {
    if (args[0] === 'auth')
      return `token-of-${args[3]}`
    return args[1] === 'user' ? login : NOT_FOUND
  })

  it('names the account the call ran under and points to the flag', () => {
    const active = refusing(`${ACTIVE}\n`).port().call(['api', '--method', 'POST', 'repos/o/r/statuses/abc'])
    expect(active).toMatchObject({ kind: 'failed', stderr: NOT_FOUND.stderr, reason: expect.stringContaining(`HTTP 404); the call ran under the active gh account ${ACTIVE}; ${POINTS_TO_THE_FLAG}`) })

    const chosen = refusing(`${ACTIVE}\n`).port({ environment: { [GH_ACCOUNT_VARIABLE]: CHOSEN } }).call(['pr', 'create'])
    expect(chosen).toMatchObject({ kind: 'failed', reason: expect.stringContaining(`the call ran under the chosen gh account ${CHOSEN}; ${POINTS_TO_THE_FLAG}`) })
  })

  it('reads the active account with the token and directory of the call it explains', () => {
    const gh = refusing(ACTIVE)
    gh.port({ timeoutSeconds: 3 }).call(['pr', 'create'], { cwd: '/repo', env: { GH_TOKEN: 'handed' }, input: 'body' })
    expect(gh.calls[1]).toEqual({ args: ['api', 'user', '--jq', '.login'], options: { cwd: '/repo', env: { GH_TOKEN: 'handed' }, timeoutMs: 3000 } })
  })

  it('names the active account without a login when gh does not say it or the budget is spent', () => {
    const unnamed = 'the call ran under the active gh account; '
    const unreadable: (GhSpawned | string)[] = ['{}', { status: 1, stdout: ACTIVE, stderr: '' }, { status: 0, stdout: ACTIVE, stderr: '', error: new Error('late') }]
    for (const answer of unreadable)
      expect(refusing(answer).port().call(['pr', 'create'])).toMatchObject({ reason: expect.stringContaining(unnamed) })
    const gh = refusing(ACTIVE)
    expect(gh.port({ budget: new GhBudgetWindow({ calls: 1, windowMs: 1000 }, () => 0) }).call(['pr', 'create'])).toMatchObject({ reason: expect.stringContaining(unnamed) })
    expect(gh.calls).toHaveLength(1)
  })

  it('leaves a read, and a write refused for another reason, as they came', () => {
    const read = refusing(ACTIVE)
    expect(read.port().call(['pr', 'view', '9'])).toMatchObject({ reason: 'gh pr view 9: gh: Not Found (HTTP 404)' })
    expect(read.calls).toHaveLength(1)
    const invalid = new InMemoryGh(() => ({ status: 1, stdout: '', stderr: 'HTTP 422' }))
    expect(invalid.port().call(['pr', 'create'])).toMatchObject({ reason: 'gh pr create: HTTP 422' })
    expect(invalid.calls).toHaveLength(1)
  })

  it('carries the account in the message of the response the nodes read', () => {
    const responding = (body: string): InMemoryGh => new InMemoryGh(args => args[1] === 'user' ? ACTIVE : { ...NOT_FOUND, stdout: `HTTP/2.0 404 Not Found\n\n${body}` })
    const ranUnder = `the call ran under the active gh account ${ACTIVE}; ${POINTS_TO_THE_FLAG} chooses the account the factory writes under`
    const post = (body: string): unknown => ghApiPost('.', responding(body).port())('repos/o/r/statuses/abc', { state: 'success' })
    expect(post('{"message":"Not Found","status":"404"}')).toEqual({ status: 404, headers: {}, body: { message: `Not Found; ${ranUnder}`, status: '404' } })
    expect(post('')).toEqual({ status: 404, headers: {}, body: { message: ranUnder } })
    expect(post('gone')).toEqual({ status: 404, headers: {}, body: { message: ranUnder } })
    expect(ghApi('.', responding('{"message":"Not Found"}').port())('repos/o/r').body).toEqual({ message: 'Not Found' })
  })

  it('tells a write of gh from a read by its arguments', () => {
    for (const write of [['api', '--method', 'POST', 'x'], ['api', '-X', 'DELETE', 'x'], ['api', 'x', '-f', 'a=b'], ['api', 'x', '-F', 'a=1'], ['api', 'x', '--raw-field', 'a=b'], ['api', 'x', '--field', 'a=1'], ['api', 'x', '--input', '-'], ['pr', 'create'], ['issue', 'close', '4']])
      expect(writesToGitHub(write), write.join(' ')).toBe(true)
    for (const read of [['api', 'x'], ['api', '--method', 'GET', 'x', '-f', 'a=b'], ['--version'], ...['checks', 'diff', 'download', 'list', 'status', 'token', 'view', 'watch'].map(verb => ['pr', verb])])
      expect(writesToGitHub(read), read.join(' ')).toBe(false)
  })
})

describe('git under the account the owner chose', () => {
  const TOKEN = `token-of-${CHOSEN}`
  const PUSH = ['push', '-q', 'origin', 'HEAD:refs/heads/feat/x']
  const ACCOUNT_SETTINGS = [
    '-c',
    'credential.helper=',
    '-c',
    'credential.helper=!gh auth git-credential',
    '-c',
    'url.https://github.com/.insteadOf=git@github.com:',
    '-c',
    'url.https://github.com/.insteadOf=ssh://git@github.com/',
  ]
  const RAN_UNDER = `the call ran under the chosen gh account ${CHOSEN}; ${POINTS_TO_THE_FLAG}`
  const ANSWERS_ITS_PUSH_URL = `case " $* " in *" remote get-url "*) echo https://github.com/acme/shop.git; exit 0;; esac`
  const REAL_GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const METHODS: Record<string, (args: string[], env?: NodeJS.ProcessEnv) => unknown> = {
    read: (args, env) => processGit.read(root, args, { env }),
    readOrNull: (args, env) => processGit.readOrNull(root, args, { env }),
    readBytes: (args, env) => processGit.readBytes(root, args, 1024, { env }).toString('utf8'),
    readLater: (args, env) => processGit.readLater(root, args, { env }),
    succeeds: (args, env) => processGit.succeeds(root, args, { env }),
  }

  const at = (name: string): string => path.join(root, name)
  const linesOf = (name: string): string[] => readFileSync(at(name), 'utf8').trimEnd().split('\n')

  function stub(name: string, script: string): string {
    const file = path.join(root, 'bin', name)
    rmSync(file, { force: true })
    writeFileSync(file, `#!/bin/sh\n${script}\n`)
    chmodSync(file, 0o755)
    return file
  }

  function recording(name: string): string {
    return `printf '%s\\n' "$@" > '${at(`${name}-args`)}'\n/usr/bin/env > '${at(`${name}-env`)}'`
  }

  function gitSaying(stderr: string): void {
    stub('git', `${ANSWERS_ITS_PUSH_URL}\n${recording('git')}\ncat >&2 <<'SAID'\n${stderr}\nSAID\nexit 128`)
  }

  async function failureOf(call: () => unknown): Promise<Error & { stderr?: string }> {
    try {
      await call()
    }
    catch (error) {
      return error as Error
    }
    throw new Error('the call did not fail')
  }

  beforeEach(() => {
    mkdirSync(at('bin'))
    stub('git', `${ANSWERS_ITS_PUSH_URL}\n${recording('git')}\nprintf answered`)
    stub('gh', `[ "$1 $2 $3 $4" = "auth token --user ${CHOSEN}" ] && echo ${TOKEN} && exit 0\nexit 1`)
    vi.stubEnv('PATH', `${at('bin')}:/usr/bin:/bin`)
    vi.stubEnv('GH_TOKEN', `token-of-${ACTIVE}`)
    vi.stubEnv(GH_ACCOUNT_VARIABLE, CHOSEN)
  })

  it('a git push of a node carries the token of the chosen account in its environment and not in its arguments', async () => {
    for (const [method, call] of Object.entries(METHODS)) {
      expect(await call(PUSH), method).toBe(method === 'succeeds' ? true : 'answered')
      expect(linesOf('git-args'), method).toEqual(['-C', root, ...ACCOUNT_SETTINGS, ...PUSH])
      expect(linesOf('git-env'), method).toEqual(expect.arrayContaining([`GH_TOKEN=${TOKEN}`, `${GH_ACCOUNT_VARIABLE}=${CHOSEN}`]))

      await call(PUSH, { PATH: process.env.PATH, HANDED: 'by the caller' })
      expect(linesOf('git-env'), method).toEqual(expect.arrayContaining([`GH_TOKEN=${TOKEN}`, 'HANDED=by the caller']))
      expect(linesOf('git-env').some(line => line.startsWith(GH_ACCOUNT_VARIABLE)), method).toBe(false)
    }
  })

  it('every command that reaches the remote runs under the chosen account, and a local one does not', () => {
    for (const command of ['fetch', 'push', 'pull', 'clone', 'ls-remote']) {
      processGit.read(root, ['-c', 'user.name=t', command, 'origin'])
      expect(linesOf('git-args'), command).toEqual(['-C', root, ...ACCOUNT_SETTINGS, '-c', 'user.name=t', command, 'origin'])
    }
    processGit.read(root, ['status', '--porcelain'])
    expect(linesOf('git-args')).toEqual(['-C', root, 'status', '--porcelain'])
    expect(linesOf('git-env')).toContain(`GH_TOKEN=token-of-${ACTIVE}`)
  })

  it('without a chosen account git runs with the arguments and environment it was given', async () => {
    for (const unchosen of [undefined, '']) {
      vi.stubEnv(GH_ACCOUNT_VARIABLE, unchosen)
      for (const env of [undefined, { PATH: process.env.PATH, HANDED: 'by the caller' }]) {
        execFileSync('git', ['-C', root, ...PUSH], { env })
        const given = { args: linesOf('git-args'), env: linesOf('git-env') }
        for (const [method, call] of Object.entries(METHODS)) {
          await call(PUSH, env)
          expect({ args: linesOf('git-args'), env: linesOf('git-env') }, method).toEqual(given)
        }
      }
    }
    gitSaying('remote: Permission denied')
    expect((await failureOf(() => processGit.read(root, PUSH))).message).toBe(`Command failed: git -C ${root} ${PUSH.join(' ')}\nremote: Permission denied\n`)
  })

  it('a refused push names the chosen account and the flag and never the token', async () => {
    gitSaying(`remote: Permission to acme/shop.git denied to ${CHOSEN}.\nfatal: the hook printed ${TOKEN}`)
    for (const method of ['read', 'readBytes', 'readLater']) {
      const refused = await failureOf(() => METHODS[method]!(PUSH))
      expect(refused.message.split('\n')[0], method).toContain(RAN_UNDER)
      expect(refused.message, method).toContain('\nremote: Permission to acme/shop.git denied')
      expect(refused.stderr, method).toBe(`remote: Permission to acme/shop.git denied to ${CHOSEN}.\nfatal: the hook printed ***`)
      expect([refused.message, refused.stack, JSON.stringify(refused)].join('\n'), method).not.toContain(TOKEN)
      expect(refused.cause, method).toBeUndefined()
    }
    expect(processGit.readOrNull(root, PUSH)).toBeNull()
    expect(processGit.succeeds(root, PUSH)).toBe(false)
  })

  describe('on a machine whose git config decides the push URL', () => {
    function machineWith(stored: string, config: string): void {
      const plain = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' }
      execFileSync(REAL_GIT, ['init', '-q', root], { env: plain })
      execFileSync(REAL_GIT, ['-C', root, 'remote', 'add', 'origin', stored], { env: plain })
      writeFileSync(at('machine-gitconfig'), config)
      vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
      vi.stubEnv('GIT_CONFIG_GLOBAL', at('machine-gitconfig'))
      stub('git', `case " $* " in *" remote get-url "*) exec '${REAL_GIT}' "$@";; esac\n${recording('git')}\nprintf answered`)
    }

    const HTTPS = 'https://github.com/acme/shop.git'
    const OVER_SSH: Record<string, [stored: string, config: string, pushUrl: string]> = {
      'insteadOf from https to ssh': [HTTPS, '[url "git@github.com:"]\n\tinsteadOf = https://github.com/\n', 'git@github.com:acme/shop.git'],
      'pushInsteadOf from https to ssh': [HTTPS, '[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n', 'git@github.com:acme/shop.git'],
      'insteadOf to an ssh:// url': [HTTPS, '[url "ssh://git@github.com/"]\n\tinsteadOf = https://github.com/\n', 'ssh://git@github.com/acme/shop.git'],
      'a shorthand': ['gh:acme/shop.git', '[url "git@github.com:"]\n\tinsteadOf = gh:\n', 'git@github.com:acme/shop.git'],
      'a host alias of ssh config': ['git@github-work:acme/shop.git', '', 'git@github-work:acme/shop.git'],
    }

    it.each(Object.entries(OVER_SSH))('%s refuses the push before it runs and names the account and the flag', async (_, [stored, config, pushUrl]) => {
      machineWith(stored, config)
      for (const method of ['read', 'readBytes', 'readLater']) {
        const refused = await failureOf(() => METHODS[method]!(PUSH))
        expect(refused.message, method).toContain(`git push origin was not run: its push URL on this machine is ${pushUrl}`)
        expect(refused.message, method).toContain(`the chosen gh account ${CHOSEN} that --gh-account names`)
        expect(refused.message, method).not.toContain(TOKEN)
      }
      expect(processGit.readOrNull(root, PUSH)).toBeNull()
      expect(processGit.succeeds(root, PUSH)).toBe(false)
      expect(existsSync(at('git-args'))).toBe(false)
    })

    it.each([HTTPS, 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git', '/srv/shop.git'])('a remote stored as %s is pushed to when no rule leads to ssh', (stored) => {
      machineWith(stored, '')
      expect(processGit.read(root, PUSH)).toBe('answered')
      expect(linesOf('git-args')).toEqual(['-C', root, ...ACCOUNT_SETTINGS, ...PUSH])
    })

    it('a push URL git cannot read refuses the push', async () => {
      machineWith(HTTPS, '')
      expect((await failureOf(() => processGit.read(root, ['push', 'gone', 'HEAD']))).message).toContain(RAN_UNDER)
      expect(existsSync(at('git-args'))).toBe(false)
    })
  })

  it('a push killed at its timeout names the chosen account too', async () => {
    stub('git', `${ANSWERS_ITS_PUSH_URL}\nexec sleep 20`)
    const failure = await failureOf(() => processGit.read(root, PUSH, { timeoutMs: 300 }))
    expect(failure).toBeInstanceOf(GitTimedOut)
    expect(failure.message).toContain(`did not answer within 0.3s and was killed; ${RAN_UNDER}`)
  })

  it('a chosen account gh holds no token of fails before git runs', async () => {
    vi.stubEnv(GH_ACCOUNT_VARIABLE, 'gone-account')
    for (const method of ['read', 'readBytes', 'readLater'])
      expect((await failureOf(() => METHODS[method]!(PUSH))).message, method).toBe('gh holds no token of gone-account; gh auth login as gone-account')
    expect(processGit.readOrNull(root, PUSH)).toBeNull()
    expect(processGit.succeeds(root, PUSH)).toBe(false)
    expect(existsSync(at('git-args'))).toBe(false)
  })

  it('a session a card is returned to runs with the token of the chosen account', () => {
    const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
    const busPath = at('bus.db')
    const db = openBus(busPath)
    appendEvent(db, { ts: '2026-12-21T00:00:00.000Z', type: 'card.started', actor: 'worker:launch:1', cardId: 7, pr: null, head: null, dedupeKey: 'start:7', payload: { session: 'session-7', worktree: attached, branch: 'feat/x' }, legacy: false })
    db.close()
    const client = stub('client', recording('client'))
    expect(claudeResume(treePullRequestsOf(treePrBusOnFakeStore(DatabaseSync, Rejection)), claudeClient, busPath, process.env, client, 10_000)(7, attached, 'merge a fresh origin/main')).toBe(true)
    expect(linesOf('client-env')).toContain(`GH_TOKEN=${TOKEN}`)
    expect(linesOf('client-args').join('\n')).not.toContain(TOKEN)
  })
})

describe('the --gh-account flag', () => {
  it('takes exactly one login or none', () => {
    expect(accountChoiceOf(['--gh-account', CHOSEN])).toBe(CHOSEN)
    expect(accountChoiceOf(['--gh-account', NO_ACCOUNT])).toBe(NO_ACCOUNT)
    for (const argv of [[], ['--gh-account'], ['--gh-account', ''], ['--gh-account', '--miko'], ['--gh-account', 'a b'], ['--gh-account', CHOSEN, 'extra'], ['--mode', 'window']])
      expect(accountChoiceOf(argv), argv.join(' ')).toBeNull()
  })

  it('installs the keep-alive of an attached repository that has none, and a later start keeps the choice', () => {
    const result = chooseAccount(attached, INSTALLED, CHOSEN, partsOf())
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(result.stdout.at(-1)).toContain(`under the gh account ${CHOSEN}`)
    expect(accountInPlist(readFileSync(attachedPlist(), 'utf8'))).toBe(CHOSEN)

    const { env } = environmentOfTheStart(attached, { [GH_ACCOUNT_VARIABLE]: 'stale' })
    expect(env[GH_ACCOUNT_VARIABLE]).toBe(CHOSEN)
    expect(accountInPlist(readFileSync(attachedPlist(), 'utf8'))).toBe(CHOSEN)
  })

  it('changes only the account of an installed keep-alive, reloads it, and none clears the choice for the next start', () => {
    installKeepAlive(attached, INSTALLED, partsOf())
    const before = readFileSync(attachedPlist(), 'utf8')
    launchctl = []
    chooseAccount(attached, INSTALLED, 'first', partsOf({ path: '/other/bin' }))
    chooseAccount(attached, INSTALLED, CHOSEN, partsOf())
    expect(launchctl.map(([verb]) => verb)).toEqual(['enable', 'bootout', 'bootstrap', 'enable', 'bootout', 'bootstrap'])
    const entry = `\t\t<key>${GH_ACCOUNT_VARIABLE}</key>\n\t\t<string>${CHOSEN}</string>\n`
    const text = readFileSync(attachedPlist(), 'utf8')
    expect(text).toContain(`</string>\n${entry}\t</dict>\n\t<key>StandardOutPath</key>`)
    expect(text.replace(entry, '')).toBe(before)

    const cleared = chooseAccount(attached, INSTALLED, NO_ACCOUNT, partsOf())
    expect(cleared.stdout.join('\n')).toContain('cleared')
    expect(accountInPlist(readFileSync(attachedPlist(), 'utf8'))).toBe('')
    const { env, printed } = environmentOfTheStart(attached, { [GH_ACCOUNT_VARIABLE]: CHOSEN })
    expect(env[GH_ACCOUNT_VARIABLE]).toBe('')
    expect(printed).toContain('under the active gh account')
    expect(accountInPlist(readFileSync(attachedPlist(), 'utf8'))).toBe('')
  })

  it('writes the same keep-alive as an install with that account, so the start that follows only finds it loaded', () => {
    for (const login of [CHOSEN, NO_ACCOUNT]) {
      rmSync(attachedPlist(), { force: true })
      installKeepAlive(attached, INSTALLED, partsOf())
      chooseAccount(attached, INSTALLED, login, partsOf())
      const recorded = readFileSync(attachedPlist(), 'utf8')
      launchctl = []
      environmentOfTheStart(attached)
      expect(launchctl, login).toEqual([['print', `${DOMAIN}/${agentLabel(attached)}`]])
      expect(readFileSync(attachedPlist(), 'utf8'), login).toBe(recorded)
    }
  })

  it('leaves the rest of the owner agent as it was rendered', () => {
    const before = installOwnerAgent()
    chooseAccount(CHECKOUT, null, CHOSEN, partsOf())
    const added = `\t<key>EnvironmentVariables</key>\n\t<dict>\n\t\t<key>${GH_ACCOUNT_VARIABLE}</key>\n\t\t<string>${CHOSEN}</string>\n\t</dict>\n`
    const text = readFileSync(ownerPlist(), 'utf8')
    expect(text).toContain(`<dict>\n${added}\t<key>Label</key>`)
    expect(text.replace(added, '')).toBe(before)
  })

  it('does not reload a loaded keep-alive that already records the account, and loads one that is not loaded', () => {
    writeFileSync(ownerPlist(), withAccountInPlist(installOwnerAgent(), CHOSEN))
    expect(chooseAccount(CHECKOUT, null, CHOSEN, partsOf()).stdout.join('\n')).toContain(CHOSEN)
    expect(launchctl).toEqual([['print', `${DOMAIN}/${OWNER_AGENT}`]])
    const verbs: string[] = []
    const unloaded = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: ([verb]) => {
      verbs.push(verb!)
      return { status: verb === 'print' ? 113 : 0, stderr: '' }
    } }))
    expect(unloaded.exitCode).toBe(0)
    expect(verbs).toEqual(['print', 'enable', 'bootout', 'bootstrap'])
  })

  it('refuses, naming why, where the account cannot be recorded', () => {
    const noAgent = chooseAccount(CHECKOUT, null, CHOSEN, partsOf())
    expect(noAgent.exitCode).toBe(1)
    expect(noAgent.stderr.join('\n')).toContain('pnpm bus:agent --apply')
    expect(existsSync(ownerPlist())).toBe(false)

    const noLaunchd = chooseAccount(attached, INSTALLED, CHOSEN, partsOf({ platform: 'linux' }))
    expect(noLaunchd.exitCode).toBe(1)
    expect(noLaunchd.stderr.join('\n')).toContain(`${GH_ACCOUNT_VARIABLE}=${CHOSEN}`)

    const fromSource = chooseAccount(attached, null, CHOSEN, partsOf())
    expect(fromSource.exitCode).toBe(1)
    expect(fromSource.stdout).toEqual([])
    expect(existsSync(attachedPlist())).toBe(false)

    writeFileSync(ownerPlist(), 'bplist00')
    const unreadable = chooseAccount(CHECKOUT, null, CHOSEN, partsOf())
    expect(unreadable.exitCode).toBe(1)
    expect(unreadable.stderr.join('\n')).toContain('not a property list')
    expect(readFileSync(ownerPlist(), 'utf8')).toBe('bplist00')
    expect(launchctl).toEqual([])
  })

  it('says so when launchctl refuses the reload', () => {
    installOwnerAgent()
    const result = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: ([verb]) => ({ status: verb === 'bootstrap' ? 5 : 0, stderr: 'Input/output error' }) }))
    expect(result.exitCode).toBe(1)
    expect(result.stderr.join('\n')).toContain('Input/output error')
    expect(result.stderr.join('\n')).not.toContain('launchctl enable')
  })

  function launchd(state: { disabled: boolean, loaded: boolean }, enableRefused = false): (args: string[]) => LaunchctlRun {
    return (args) => {
      launchctl.push(args)
      const [verb] = args
      if (verb === 'enable') {
        if (enableRefused)
          return { status: 1, stderr: 'Operation not permitted\n' }
        state.disabled = false
      }
      if (verb === 'bootout') {
        if (!state.loaded)
          return { status: 3, stderr: 'No such process' }
        state.loaded = false
      }
      if (verb === 'bootstrap') {
        if (state.disabled || state.loaded)
          return { status: 5, stderr: 'Input/output error\n' }
        state.loaded = true
      }
      return { status: 0, stderr: '' }
    }
  }

  it('a disabled agent is enabled before it is booted out and bootstrapped', () => {
    installOwnerAgent()
    const state = { disabled: true, loaded: false }
    const result = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: launchd(state) }))
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(launchctl.map(([verb]) => verb)).toEqual(['enable', 'bootout', 'bootstrap'])
    expect(state).toEqual({ disabled: false, loaded: true })
    expect(result.stdout[0]).toBe(`[factory:start] reloaded the agent ${OWNER_AGENT}: enabled, bootstrapped`)
  })

  it('a loaded agent is booted out and bootstrapped, and one line says what was done', () => {
    installOwnerAgent()
    const state = { disabled: false, loaded: true }
    const result = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: launchd(state) }))
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(state.loaded).toBe(true)
    expect(result.stdout).toHaveLength(2)
    expect(result.stdout[0]).toBe(`[factory:start] reloaded the agent ${OWNER_AGENT}: enabled, booted out the loaded one, bootstrapped`)
  })

  it('a keep-alive installed for the first time says it was enabled and bootstrapped', () => {
    const result = installKeepAlive(attached, INSTALLED, partsOf({ launchctl: launchd({ disabled: true, loaded: false }) }))
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(result.stdout[0]).toBe(`[factory:start] reloaded the agent ${agentLabel(attached)}: enabled, bootstrapped`)
  })

  it('a refused enable does not stop the reload, and a bootstrap refused after it names both reasons in one line', () => {
    const refusal = `launchctl enable ${DOMAIN}/${OWNER_AGENT} was refused (exit 1): Operation not permitted`
    installOwnerAgent()
    const reloaded = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: launchd({ disabled: false, loaded: true }, true) }))
    expect(reloaded.exitCode, reloaded.stderr.join('\n')).toBe(0)
    expect(reloaded.stdout[0]).toBe(`[factory:start] reloaded the agent ${OWNER_AGENT}: booted out the loaded one, bootstrapped; ${refusal}`)

    installOwnerAgent()
    const refused = chooseAccount(CHECKOUT, null, CHOSEN, partsOf({ launchctl: launchd({ disabled: true, loaded: false }, true) }))
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toEqual([`[factory:start] wrote ${ownerPlist()}, but launchctl bootstrap ${DOMAIN} refused it (exit 5): Input/output error; ${refusal}`])
  })

  it('a running process stamped with an account restarts once the choice is cleared, and not for a start that knows of no choice', () => {
    const stamped = { pid: 1, args: `node supervisor.js --agent-env.${GH_ACCOUNT_VARIABLE}.${CHOSEN} ${BUS_FLAG} /x/bus.db` }
    const unstamped = { pid: 2, args: `node supervisor.js ${BUS_FLAG} /x/bus.db` }
    expect(stampedOtherwise(stamped, { [GH_ACCOUNT_VARIABLE]: '' })).toBe(true)
    expect(stampedOtherwise(unstamped, { [GH_ACCOUNT_VARIABLE]: '' })).toBe(false)
    expect(stampedOtherwise(stamped, {})).toBe(false)
    expect(stampedOtherwise(stamped, { [GH_ACCOUNT_VARIABLE]: CHOSEN })).toBe(false)
  })
})
