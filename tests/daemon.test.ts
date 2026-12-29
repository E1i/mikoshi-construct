import type { AgentOptions, DaemonResult, Evidence } from './daemon-workflow.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runAttach } from '../src/commands/attach/index.js'
import { readDaemonObjects } from '../src/commands/cost/daemon.js'
import { costJson, costReport, projectKey } from '../src/commands/cost/index.js'
import { labelledAgentTokens, labelledTranscripts } from '../src/commands/cost/source.js'
import { askDetach } from '../src/commands/detach/index.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'
import { UNREAD_BUS } from './cost-roots.js'
import { commandOf, CORE, evidenceDirectoryOf, fakeConstruct, REPO_ROOT, run, runWorkflow } from './daemon-workflow.js'
import { useIsolatedHome } from './isolated-home.js'

const TWINS = ['scripts/construct/daemon-run.mjs', 'scripts/construct/daemon.workflow']
const ADAPTER = '.construct/daemon/sample'
const RUN = '20261028T101010123Z-4242'
const EXISTING_MONOREPO = path.join(import.meta.dirname, 'fixtures/existing-monorepo')
const ui = createUi(resolveTheme({ plain: true }), silentWriter)

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

function scratch(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix))
  directories.push(directory)
  return directory
}

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

function repository(objects: string[]): string {
  const root = scratch('construct-daemon-')
  for (const file of CORE)
    cpSync(path.join(REPO_ROOT, file), path.join(root, file))
  write(root, 'extension/manifest.json', '{"manifest_version":3,"name":"sample","version":"1.0.0"}\n')
  write(root, `${ADAPTER}/mechanic.md`, 'Open the page and save what you saw.\n')
  write(root, `${ADAPTER}/objects.mjs`, `for (const id of ${JSON.stringify(objects)}) console.log(JSON.stringify({ id }))\n`)
  write(root, `${ADAPTER}/prepare.mjs`, [
    'import { writeFileSync } from \'node:fs\'',
    'const [copy, id] = process.argv.slice(2)',
    'if (id.startsWith(\'broken\')) { console.error(\'no data for \' + id); process.exit(1) }',
    'writeFileSync(copy + \'/object.json\', JSON.stringify({ id }))',
    'console.log(\'prepared \' + id)',
    '',
  ].join('\n'))
  write(root, `${ADAPTER}/success.mjs`, [
    'import { existsSync } from \'node:fs\'',
    'const [evidence] = process.argv.slice(2)',
    'if (!existsSync(evidence + \'/lab-1.json\')) { console.log(\'no lab output in \' + evidence); process.exit(1) }',
    'console.log(\'the badge was seen\')',
    '',
  ].join('\n'))
  write(root, `${ADAPTER}/adapter.json`, JSON.stringify({
    extension: { directory: 'extension' },
    prepare: `node ${ADAPTER}/prepare.mjs`,
    objects: `node ${ADAPTER}/objects.mjs`,
    mechanic: `${ADAPTER}/mechanic.md`,
    success: `node ${ADAPTER}/success.mjs`,
  }))
  return root
}

function nameModels(root: string, models: Record<string, string>): void {
  const adapterFile = path.join(root, ADAPTER, 'adapter.json')
  writeFileSync(adapterFile, JSON.stringify({ ...JSON.parse(readFileSync(adapterFile, 'utf8')) as Record<string, unknown>, models }))
}

const SESSION_MODEL = 'no model option'

async function runDaemon(root: string, objects: number, limit?: number, mechanicReturns: unknown = 'observed', models?: Record<string, string>): Promise<{ result: DaemonResult, mechanics: string[], prompts: string[], widest: number, labCopies: string[], modelOf: Record<string, string | undefined> }> {
  const modelOf: Record<string, string | undefined> = {}
  const mechanics: string[] = []
  const prompts: string[] = []
  const labCopies: string[] = []
  let active = 0
  let widest = 0
  async function agent(prompt: string, options: AgentOptions = {}): Promise<unknown> {
    modelOf[options.label ?? ''] = 'model' in options ? options.model : SESSION_MODEL
    if (options.schema != null) {
      const command = commandOf(prompt)
      const commandResult = run(root, command)
      if (command.includes(' prepare '))
        labCopies.push(...[JSON.parse(commandResult.stdout) as { labCopy: string | null }].flatMap(prepared => prepared.labCopy ?? []))
      return commandResult
    }
    mechanics.push(options.label ?? '')
    prompts.push(prompt)
    if (mechanicReturns == null)
      return null
    active += 1
    widest = Math.max(widest, active)
    await new Promise(resolve => setImmediate(resolve))
    const evidence = evidenceDirectoryOf(prompt)
    write(root, `${evidence}/lab-1.json`, '{"observed":true}\n')
    write(root, `${evidence}/shot.png`, 'png')
    write(root, `${evidence}/console.json`, '[]\n')
    active -= 1
    return 'observed'
  }
  const args = { adapter: ADAPTER, run: RUN, ...(limit == null ? {} : { limit }), ...(models == null ? {} : { models }) }
  const result = await runWorkflow(args, agent)
  expect(result.objects).toHaveLength(objects)
  return { result, mechanics, prompts, widest, labCopies, modelOf }
}

function evidenceOf(root: string, object: string): Evidence {
  return JSON.parse(readFileSync(path.join(root, '.construct/daemon', RUN, object, 'evidence.json'), 'utf8')) as Evidence
}

describe('daemon.workflow and daemon-run.mjs', () => {
  it('builds an object\'s evidence.json from the success command\'s exit and line and the lab output paths', async () => {
    const root = repository(['alpha'])

    const { result } = await runDaemon(root, 1)

    const directory = `.construct/daemon/${RUN}/alpha`
    const expected = {
      object: 'alpha',
      verdict: 'holds',
      line: 'the badge was seen',
      lab: [`${directory}/lab-1.json`],
      screenshot: `${directory}/shot.png`,
      console: `${directory}/console.json`,
      agent: `daemon:${RUN}:alpha`,
    }
    expect(evidenceOf(root, 'alpha')).toEqual(expected)
    expect(result.objects).toEqual([expected])
  })

  it('the prompt says hands paths resolve against the evidence directory', async () => {
    const root = repository(['alpha'])

    const { prompts } = await runDaemon(root, 1)

    const directory = `.construct/daemon/${RUN}/alpha`
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(`hands runs with its working directory in ${directory}, so a path you pass to hands, a screenshot or a file to upload, resolves against the evidence directory`)
  })

  it('each role runs on the model the adapter names, then on the one the args name, else on that of the session', async () => {
    const observed = `daemon:${RUN}:alpha`
    const [prepare, verdict, unobserved] = ['prepare', 'verdict', 'unobserved'].map(step => `${step}:${RUN}:alpha`) as [string, string, string]
    const report = `report:${RUN}`
    const root = repository(['alpha'])

    expect((await runDaemon(root, 1)).modelOf).toEqual({ objects: SESSION_MODEL, [prepare]: SESSION_MODEL, [observed]: SESSION_MODEL, [verdict]: SESSION_MODEL, [report]: SESSION_MODEL })

    const args = { command: 'args-command', object: 'args-object' }
    expect((await runDaemon(root, 1, undefined, 'observed', args)).modelOf).toEqual({ objects: 'args-command', [prepare]: 'args-command', [observed]: 'args-object', [verdict]: 'args-command', [report]: 'args-command' })

    nameModels(root, { command: 'adapter-command' })
    expect((await runDaemon(root, 1, undefined, 'observed', args)).modelOf).toEqual({ objects: 'args-command', [prepare]: 'adapter-command', [observed]: 'args-object', [verdict]: 'adapter-command', [report]: 'adapter-command' })

    nameModels(root, { command: 'adapter-command', object: 'adapter-object' })
    expect((await runDaemon(root, 1, undefined, null)).modelOf).toEqual({ objects: SESSION_MODEL, [prepare]: 'adapter-command', [observed]: 'adapter-object', [unobserved]: 'adapter-command', [report]: 'adapter-command' })
  })

  it('objects prints the models of an adapter that has them and no key for one that has none', () => {
    const root = repository(['alpha'])
    const listed = (): Record<string, unknown> => JSON.parse(run(root, `node scripts/construct/daemon-run.mjs objects ${ADAPTER}`).stdout) as Record<string, unknown>

    expect(listed()).not.toHaveProperty('models')
    nameModels(root, { object: 'adapter-object' })
    expect(listed().models).toEqual({ object: 'adapter-object' })
  })

  it('the agent of an object is told to read the digest and not the raw output', async () => {
    const root = repository(['alpha'])

    const { prompts: [prompt] } = await runDaemon(root, 1)

    expect(prompt).toMatch(/ hands --extension .* --digest '<css selector>' -- -s 'alpha' /)
    expect(prompt).toContain('Open a raw file only when the digest does not answer')
    expect(prompt).toContain('console.json and network.json')
    expect(prompt).not.toContain('the JSON stdout of each lab command')
  })

  it('names network.json in the evidence only when the lab wrote it', () => {
    const root = repository(['alpha'])
    const directory = `.construct/daemon/${RUN}/alpha`
    const verdict = (): number => run(root, `node scripts/construct/daemon-run.mjs verdict ${ADAPTER} ${RUN} alpha --agent a`).exitCode

    expect(verdict()).toBe(0)
    expect(evidenceOf(root, 'alpha')).not.toHaveProperty('network')
    write(root, `${directory}/network.json`, '{"session":"alpha","requests":[]}\n')
    expect(verdict()).toBe(0)
    expect(evidenceOf(root, 'alpha').network).toBe(`${directory}/network.json`)
  })

  it('records an object whose prepare fails as unobserved and starts no agent for it', async () => {
    const root = repository(['alpha', 'broken'])

    const { result, mechanics } = await runDaemon(root, 2)

    expect(mechanics).toEqual([`daemon:${RUN}:alpha`])
    expect(evidenceOf(root, 'broken')).toEqual({ object: 'broken', verdict: 'unobserved', line: 'prepare exited 1: no data for broken', lab: [], screenshot: null, console: null, agent: null })
    expect(result.unobserved).toEqual(['broken'])
  })

  it('records an object whose mechanic agent returns nothing as unobserved with its agent label', async () => {
    const root = repository(['alpha'])

    const { result, labCopies } = await runDaemon(root, 1, undefined, null)

    const expected = { object: 'alpha', verdict: 'unobserved', line: 'the agent did not return', lab: [], screenshot: null, console: null, agent: `daemon:${RUN}:alpha` }
    expect(evidenceOf(root, 'alpha')).toEqual(expected)
    expect(result.unobserved).toEqual(['alpha'])
    expect(labCopies).toHaveLength(1)
    expect(existsSync(labCopies[0] as string)).toBe(false)
  })

  it('removes the lab copy once the verdict is written and when prepare fails', async () => {
    const root = repository(['alpha', 'broken'])

    const { labCopies } = await runDaemon(root, 2)

    expect(labCopies).toHaveLength(1)
    expect(existsSync(labCopies[0] as string)).toBe(false)
  })

  it('removes only a daemon-<object>-* directory directly under the temporary directory', () => {
    const root = repository(['alpha'])
    const elsewhere = scratch('construct-daemon-other-')
    const misnamed = scratch('daemon-beta-')

    run(root, `node scripts/construct/daemon-run.mjs unobserved ${ADAPTER} ${RUN} alpha --line gone --lab ${elsewhere}`)
    run(root, `node scripts/construct/daemon-run.mjs unobserved ${ADAPTER} ${RUN} alpha --line gone --lab ${misnamed}`)

    expect(existsSync(elsewhere)).toBe(true)
    expect(existsSync(misnamed)).toBe(true)
    expect(evidenceOf(root, 'alpha')).toMatchObject({ verdict: 'unobserved', line: 'gone', agent: null })
  })

  it('keeps a daemon-<object>-* directory nested below the temporary directory', () => {
    const root = repository(['alpha'])
    const nested = path.join(scratch('construct-daemon-parent-'), 'daemon-alpha-nested')
    mkdirSync(nested)

    run(root, `node scripts/construct/daemon-run.mjs unobserved ${ADAPTER} ${RUN} alpha --line gone --lab ${nested}`)

    expect(existsSync(nested)).toBe(true)
  })

  it('records an object whose success command exits 1 as false with its line', async () => {
    const root = repository(['alpha'])
    write(root, `${ADAPTER}/success.mjs`, 'console.log(\'the badge was missing\')\nprocess.exit(1)\n')

    const { result } = await runDaemon(root, 1)

    expect(evidenceOf(root, 'alpha')).toMatchObject({ verdict: 'false', line: 'the badge was missing' })
    expect(result.objects[0]).toMatchObject({ verdict: 'false' })
  })

  it('runs no more than the limit of objects at once', async () => {
    const root = repository(['a', 'b', 'c', 'd', 'e'])

    const { mechanics, widest } = await runDaemon(root, 5, 2)

    expect(mechanics).toHaveLength(5)
    expect(widest).toBe(2)
  })

  it('runs two objects at once when no limit is given', async () => {
    const root = repository(['a', 'b', 'c'])

    expect((await runDaemon(root, 3)).widest).toBe(2)
  })

  it('keeps the carried twins identical to the sources', () => {
    for (const file of TWINS)
      expect(readFileSync(path.join(REPO_ROOT, 'templates/ai/claude', file), 'utf8')).toBe(readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  })
})

interface Pass {
  result: DaemonResult
  calls: { label: string, prompt: string, model: string | undefined }[]
  observing: string[]
  profiles: string[]
  labCopies: string[]
}

async function pass(root: string, args: Record<string, unknown>, mechanicReturns: unknown = 'observed', triageReturns: unknown = '\n the badge is grey, decide whether grey counts \nmore'): Promise<Pass> {
  const seen: Omit<Pass, 'result'> = { calls: [], observing: [], profiles: [], labCopies: [] }
  async function agent(prompt: string, options: AgentOptions = {}): Promise<unknown> {
    const label = options.label ?? ''
    seen.calls.push({ label, prompt, model: options.model })
    if (options.schema != null) {
      const ran = run(root, commandOf(prompt))
      if (label.startsWith('prepare:') && ran.exitCode === 0) {
        const { profile, labCopy } = JSON.parse(ran.stdout) as { profile?: string, labCopy: string | null }
        seen.profiles.push(...profile == null ? [] : [profile])
        seen.labCopies.push(...labCopy == null ? [] : [labCopy])
        directories.push(...profile == null ? [] : [profile])
      }
      return ran
    }
    if (label.startsWith('triage:'))
      return triageReturns
    seen.observing.push(prompt)
    if (mechanicReturns != null)
      write(root, `${evidenceDirectoryOf(prompt)}/lab-1.json`, '{"observed":true}\n')
    return mechanicReturns
  }
  const result = await runWorkflow({ adapter: ADAPTER, run: RUN, ...args }, agent)
  return { result, ...seen }
}

function successExits(root: string, codes: Record<string, number>): void {
  write(root, `${ADAPTER}/success.mjs`, [
    `const code = ${JSON.stringify(codes)}[process.argv[2].split('/').at(-1)]`,
    'console.log(\'exit \' + code)',
    'process.exit(code)',
    '',
  ].join('\n'))
}

describe('an object the success command leaves to a person', () => {
  it('a success command that exits 3 sends the object to triage and any other code stays unobserved', async () => {
    const root = repository(['held', 'missed', 'two', 'seen', 'four'])
    successExits(root, { held: 0, missed: 1, two: 2, seen: 3, four: 4 })

    const { result, calls } = await pass(root, {})

    expect(result.objects.map(({ object, verdict, line }) => [object, verdict, line])).toEqual([
      ['held', 'holds', 'exit 0'],
      ['missed', 'false', 'exit 1'],
      ['two', 'unobserved', 'exit 2'],
      ['seen', 'triage', 'exit 3'],
      ['four', 'unobserved', 'exit 4'],
    ])
    expect(evidenceOf(root, 'seen')).toMatchObject({ verdict: 'triage', line: 'exit 3' })
    expect(result.unobserved).toEqual(['two', 'four'])
    expect(result.triage).toEqual([{ object: 'seen', line: 'the badge is grey, decide whether grey counts' }])
    const triaged = calls.filter(call => call.label.startsWith('triage:'))
    expect(triaged.map(call => call.label)).toEqual([`triage:${RUN}:seen`])
    expect(triaged[0]?.prompt).toContain(`Read the evidence directory .construct/daemon/${RUN}/seen/`)
    expect(triaged[0]?.prompt).toContain('Change nothing')
  })

  it('the triage agent runs on the model of its role and one that returns nothing leaves the verdict to triage', async () => {
    const root = repository(['seen'])
    successExits(root, { seen: 3 })
    const triageModel = ({ calls }: Pass): string | undefined => calls.find(call => call.label === `triage:${RUN}:seen`)?.model

    expect(triageModel(await pass(root, {}))).toBeUndefined()
    expect(triageModel(await pass(root, { models: { triage: 'args-triage' } }))).toBe('args-triage')
    nameModels(root, { triage: 'adapter-triage' })
    const last = await pass(root, { models: { triage: 'args-triage' } }, 'observed', null)

    expect(triageModel(last)).toBe('adapter-triage')
    expect(last.result.triage).toEqual([{ object: 'seen', line: 'the triage agent did not return' }])
    expect(last.result.objects[0]?.verdict).toBe('triage')
  })
})

describe('a preparation kept for a later pass', () => {
  const SECOND_RUN = '20261028T111111123Z-4343'
  const LOCKS = ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort']

  function baseProfile(): string {
    const base = scratch('construct-daemon-base-')
    write(base, 'Default/Preferences', '{"login":true}\n')
    for (const lock of LOCKS)
      write(base, lock, 'held\n')
    chmodSync(base, 0o755)
    return base
  }

  function evidenceIn(root: string, runId: string): Evidence {
    return JSON.parse(readFileSync(path.join(root, '.construct/daemon', runId, 'alpha/evidence.json'), 'utf8')) as Evidence
  }

  function preparedFile(root: string): string {
    return path.join(root, '.construct/daemon', RUN, 'alpha/prepared.json')
  }

  function profilesOf(object: string): string[] {
    return readdirSync(tmpdir()).filter(name => name.startsWith(`daemon-profile-${object}-`))
  }

  it('a second pass starts from the profile the first pass kept and removes it after the verdict', async () => {
    const root = repository(['alpha'])
    const first = await pass(root, { keepPreparation: true, baseProfile: baseProfile() })
    const [profile] = first.profiles as [string]

    expect(path.dirname(profile)).toBe(realpathSync(tmpdir()))
    expect(path.basename(profile)).toMatch(/^daemon-profile-alpha-/)
    expect(statSync(profile).mode & 0o777).toBe(0o700)
    expect(readdirSync(profile)).toEqual(['Default'])
    expect(JSON.parse(readFileSync(preparedFile(root), 'utf8'))).toEqual({ profile, ready: true })
    expect(first.observing[0]).toContain(` --profile '${profile}'`)
    expect(first.observing[0]).not.toContain('--profile-from')
    expect(first.observing[0]).not.toContain('already prepared: an earlier pass')

    const second = await pass(root, { run: SECOND_RUN, preparationOf: RUN, baseProfile: baseProfile() })

    expect(second.profiles).toEqual([profile])
    expect(second.observing[0]).toContain(` --profile '${profile}'`)
    expect(second.observing[0]).not.toContain('--profile-from')
    expect(second.observing[0]).toContain('The state of the browser is already prepared')
    expect(evidenceIn(root, SECOND_RUN)).toMatchObject({ verdict: 'holds' })
    expect(evidenceIn(root, SECOND_RUN)).not.toHaveProperty('preparation')
    expect(existsSync(profile)).toBe(false)
    expect(second.labCopies).toHaveLength(1)
    expect(second.labCopies).not.toEqual(first.labCopies)
    for (const labCopy of [...first.labCopies, ...second.labCopies])
      expect(existsSync(labCopy)).toBe(false)
    for (const runId of [RUN, SECOND_RUN])
      expect(readdirSync(path.join(root, '.construct/daemon', runId, 'alpha'), { withFileTypes: true }).filter(entry => entry.isDirectory())).toEqual([])
  })

  it('an object with no kept profile is prepared as usual and its evidence says so', async () => {
    const root = repository(['alpha', 'broken'])
    const base = baseProfile()

    const { observing, profiles, result } = await pass(root, { run: SECOND_RUN, preparationOf: RUN, baseProfile: base })

    expect(profiles).toEqual([])
    expect(observing).toHaveLength(1)
    expect(observing[0]).toContain(` --profile-from '${base}'`)
    expect(observing[0]).not.toContain('already prepared: an earlier pass')
    expect(evidenceIn(root, SECOND_RUN)).toMatchObject({ verdict: 'holds', preparation: 'fresh' })
    expect(result.unobserved).toEqual(['broken'])
    expect(JSON.parse(readFileSync(path.join(root, '.construct/daemon', SECOND_RUN, 'broken/evidence.json'), 'utf8'))).toMatchObject({ verdict: 'unobserved', preparation: 'fresh' })
  })

  it('a prepared.json that names no profile of the object is not followed', async () => {
    const root = repository(['alpha'])
    const others = [scratch('construct-daemon-other-'), scratch('daemon-profile-beta-'), path.join(scratch('construct-daemon-parent-'), 'daemon-profile-alpha-nested')]
    mkdirSync(others[2] as string)

    for (const text of [...others.map(profile => JSON.stringify({ profile, ready: true })), '{', 'null', '{"profile":1}']) {
      write(path.dirname(preparedFile(root)), 'prepared.json', text)
      expect((await pass(root, { run: SECOND_RUN, preparationOf: RUN })).profiles, text).toEqual([])
      expect(evidenceIn(root, SECOND_RUN).preparation, text).toBe('fresh')
    }
    for (const profile of others) {
      run(root, `node scripts/construct/daemon-run.mjs verdict ${ADAPTER} ${RUN} alpha --agent a --profile ${profile}`)
      expect(existsSync(profile)).toBe(true)
    }
  })

  it('a pass whose agent did not return keeps no half-prepared profile', async () => {
    const root = repository(['alpha'])

    const { profiles, result } = await pass(root, { keepPreparation: true }, null)

    expect(result.unobserved).toEqual(['alpha'])
    expect(profiles).toHaveLength(1)
    expect(existsSync(profiles[0] as string)).toBe(false)
  })

  it('a profile whose agent never returned is not handed to a later pass as prepared', async () => {
    const root = repository(['alpha'])
    const prepared = JSON.parse(run(root, `node scripts/construct/daemon-run.mjs prepare ${ADAPTER} ${RUN} alpha --keep`).stdout) as { profile: string, labCopy: string }
    directories.push(prepared.profile, prepared.labCopy)

    const later = await pass(root, { run: SECOND_RUN, preparationOf: RUN })

    expect(later.profiles).toEqual([])
    expect(later.observing[0]).not.toContain('already prepared: an earlier pass')
    expect(evidenceIn(root, SECOND_RUN).preparation).toBe('fresh')
  })

  it('a prepare step that does not report leaves no kept profile behind', async () => {
    const root = repository(['alpha'])
    let profile = ''
    async function agent(prompt: string, options: AgentOptions = {}): Promise<unknown> {
      const ran = run(root, commandOf(prompt))
      if (options.label !== `prepare:${RUN}:alpha`)
        return ran
      profile = (JSON.parse(ran.stdout) as { profile: string }).profile
      expect(existsSync(profile)).toBe(true)
      return null
    }

    const result = await runWorkflow({ adapter: ADAPTER, run: RUN, keepPreparation: true }, agent)

    expect(result.objects[0]).toMatchObject({ verdict: 'unobserved', line: 'prepare did not report' })
    expect(existsSync(profile)).toBe(false)
  })

  it('a reused profile carries no hands records of an earlier session', async () => {
    const records = ['hands.console-before.json', 'hands.journal.jsonl']
    const labSource = readFileSync(path.join(REPO_ROOT, 'scripts/construct/browser-lab.mjs'), 'utf8')
    for (const record of records)
      expect(labSource).toContain(`= '${record}'`)
    const root = repository(['alpha'])
    const base = baseProfile()
    records.forEach(record => write(base, record, '[]\n'))
    const [profile] = (await pass(root, { keepPreparation: true, baseProfile: base })).profiles as [string]
    expect(readdirSync(profile)).toEqual(['Default'])
    records.forEach(record => write(profile, record, '[]\n'))

    const reused = JSON.parse(run(root, `node scripts/construct/daemon-run.mjs prepare ${ADAPTER} ${SECOND_RUN} alpha --from ${RUN}`).stdout) as { profile: string, labCopy: string }
    directories.push(reused.labCopy)

    expect(reused.profile).toBe(profile)
    expect(readdirSync(profile)).toEqual(['Default'])
  })

  it('a prepare that fails or is refused leaves no profile it made', () => {
    const root = repository(['broken-kept'])
    const prepare = (options: string): ReturnType<typeof run> => run(root, `node scripts/construct/daemon-run.mjs prepare ${ADAPTER} ${RUN} broken-kept ${options}`)

    expect(JSON.parse(prepare('--keep').stdout)).toMatchObject({ prepared: false })
    const absent = prepare('--keep --profile-from absent-base')
    expect(absent.exitCode).toBe(1)
    expect(absent.stderr).toMatch(/^the base profile .*absent-base does not exist/)
    write(root, `${ADAPTER}/adapter.json`, '{}')
    expect(prepare('--keep').exitCode).toBe(1)
    expect(profilesOf('broken-kept')).toEqual([])
  })

  it('a run continued with a kept preparation replaces its earlier profile', async () => {
    const root = repository(['alpha'])

    const [first] = (await pass(root, { keepPreparation: true })).profiles as [string]
    const [second] = (await pass(root, { keepPreparation: true })).profiles as [string]

    expect(existsSync(first)).toBe(false)
    expect(existsSync(second)).toBe(true)
  })

  it('keepPreparation and preparationOf together are refused before any agent starts', async () => {
    const root = repository(['alpha'])

    const { result, calls } = await pass(root, { keepPreparation: true, preparationOf: RUN })

    expect(result).toMatchObject({ status: 'refused', objects: [] })
    expect(result.line).toContain('exclude each other')
    expect(calls).toEqual([])
    for (const options of [`--keep --from ${RUN}`, '--profile-from base'])
      expect(run(root, `node scripts/construct/daemon-run.mjs prepare ${ADAPTER} ${RUN} alpha ${options}`).exitCode).toBe(2)
  })

  it('a run without the new args asks for no profile and records no preparation', async () => {
    const root = repository(['alpha'])

    const { calls, profiles } = await pass(root, {})

    expect(profiles).toEqual([])
    expect(calls.filter(call => /--keep|--from|--profile |--fresh/.test(call.prompt)).map(call => call.label)).toEqual([])
    expect(existsSync(preparedFile(root))).toBe(false)
    expect(evidenceOf(root, 'alpha')).not.toHaveProperty('preparation')
  })

  it('the browser files left out of a kept profile are the ones the browser lab leaves out', () => {
    const listOf = (file: string): string | undefined => readFileSync(path.join(REPO_ROOT, file), 'utf8').match(/^const PROFILE_RUNTIME_FILES = .*$/m)?.[0]

    expect(listOf('scripts/construct/daemon-run.mjs')).toContain(LOCKS.map(name => `'${name}'`).join(', '))
    expect(listOf('scripts/construct/daemon-run.mjs')).toBe(listOf('scripts/construct/browser-lab.mjs'))
  })
})

describe('the cost of a daemon object', () => {
  it('is the token sum of its agent\'s transcript', () => {
    const projects = scratch('construct-daemon-projects-')
    const label = `daemon:${RUN}:alpha`
    const runDirectory = path.join(projects, projectKey('/repo'), 'session-1', 'subagents', 'workflows', 'wf-1')
    const assistant = (requestId: string, input: number, output: number): string => JSON.stringify({ requestId, timestamp: '2026-10-28T10:00:00Z', message: { role: 'assistant', usage: { input_tokens: input, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: output } } })
    write(runDirectory, 'agent-a1.jsonl', [assistant('r1', 100, 10), assistant('r1', 100, 10), assistant('r2', 200, 20)].join('\n'))
    write(runDirectory, 'agent-a1.meta.json', JSON.stringify({ description: label }))
    write(runDirectory, 'agent-a2.jsonl', assistant('r3', 9000, 900))
    write(runDirectory, 'agent-a2.meta.json', JSON.stringify({ description: `daemon:${RUN}:beta` }))

    const index = labelledTranscripts('/repo', projects)

    expect(labelledAgentTokens(index, label)).toBe(100 + 5 + 10 + 200 + 5 + 20)
    expect(labelledAgentTokens(index, `daemon:${RUN}:gamma`)).toBeNull()
    expect(labelledAgentTokens(labelledTranscripts('/other', projects), label)).toBeNull()
  })

  it('sums every transcript that carries the same label', () => {
    const projects = scratch('construct-daemon-projects-')
    const label = `daemon:${RUN}:alpha`
    const runDirectory = path.join(projects, projectKey('/repo'), 'session-1', 'subagents', 'workflows', 'wf-1')
    const assistant = (requestId: string, input: number, output: number): string => JSON.stringify({ requestId, timestamp: '2026-10-28T10:00:00Z', message: { role: 'assistant', usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output } } })
    write(runDirectory, 'agent-a1.jsonl', assistant('r1', 100, 10))
    write(runDirectory, 'agent-a1.meta.json', JSON.stringify({ description: label }))
    write(runDirectory, 'agent-a2.jsonl', assistant('r2', 200, 20))
    write(runDirectory, 'agent-a2.meta.json', JSON.stringify({ description: label }))

    expect(labelledAgentTokens(labelledTranscripts('/repo', projects), label)).toBe(100 + 10 + 200 + 20)
  })
})

describe('detach and .construct/daemon', () => {
  useIsolatedHome()

  function git(dir: string, ...args: string[]): void {
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir })
  }

  function attachable(): string {
    const dir = scratch('construct-daemon-detach-')
    cpSync(EXISTING_MONOREPO, dir, { recursive: true })
    git(dir, 'init', '-q')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'base')
    return dir
  }

  function writeEvidence(dir: string): void {
    write(dir, `.construct/daemon/${RUN}/alpha/evidence.json`, '{}\n')
    write(dir, `.construct/daemon/${RUN}/alpha/shot.png`, 'png')
  }

  it('removes a .construct/daemon created after attach', async () => {
    const dir = attachable()
    expect((await runAttach(ui, { dir, harness: 'pnpm run quality', requiredCheck: 'gate', yes: true })).status).toBe('done')
    writeEvidence(dir)

    const result = await askDetach(ui, { dir, yes: true })

    expect(result.removed).toEqual(expect.arrayContaining([`.construct/daemon/${RUN}/alpha/evidence.json`, `.construct/daemon/${RUN}/alpha`, `.construct/daemon/${RUN}`, '.construct/daemon']))
    expect(existsSync(path.join(dir, '.construct/daemon'))).toBe(false)
  })

  it('keeps a .construct/daemon that was there before attach', async () => {
    const dir = attachable()
    write(dir, `${ADAPTER}/adapter.json`, '{}\n')
    expect((await runAttach(ui, { dir, harness: 'pnpm run quality', requiredCheck: 'gate', yes: true })).status).toBe('done')
    writeEvidence(dir)

    await askDetach(ui, { dir, yes: true })

    expect(existsSync(path.join(dir, `.construct/daemon/${RUN}/alpha/evidence.json`))).toBe(true)
    expect(existsSync(path.join(dir, `${ADAPTER}/adapter.json`))).toBe(true)
  })

  async function attached(): Promise<string> {
    const dir = attachable()
    expect((await runAttach(ui, { dir, harness: 'pnpm run quality', requiredCheck: 'gate', yes: true })).status).toBe('done')
    return dir
  }

  const exists = (dir: string, file: string): boolean => existsSync(path.join(dir, file))

  it('removes only the run directory and keeps an adapter written after attach', async () => {
    const dir = await attached()
    write(dir, `${ADAPTER}/adapter.json`, '{}\n')
    writeEvidence(dir)

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, `.construct/daemon/${RUN}`)).toBe(false)
    expect(exists(dir, `${ADAPTER}/adapter.json`)).toBe(true)
  })

  it('keeps a run directory holding a git-tracked file', async () => {
    const dir = await attached()
    writeEvidence(dir)
    git(dir, 'add', '-f', `.construct/daemon/${RUN}/alpha/evidence.json`)
    git(dir, 'commit', '-qm', 'track evidence')

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, `.construct/daemon/${RUN}/alpha/evidence.json`)).toBe(true)
  })

  it('removes a run directory with its cost.json and keeps one whose cost.json is tracked', async () => {
    const dir = await attached()
    const trackedRun = '20261028T101010125Z-7'
    writeEvidence(dir)
    write(dir, `.construct/daemon/${RUN}/cost.json`, '{}\n')
    write(dir, `.construct/daemon/${trackedRun}/cost.json`, '{}\n')
    git(dir, 'add', '-f', `.construct/daemon/${trackedRun}/cost.json`)
    git(dir, 'commit', '-qm', 'track cost')

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, `.construct/daemon/${RUN}`)).toBe(false)
    expect(exists(dir, `.construct/daemon/${trackedRun}/cost.json`)).toBe(true)
  })

  it('keeps a run directory with a subdirectory inside an object directory', async () => {
    const dir = await attached()
    writeEvidence(dir)
    write(dir, `.construct/daemon/${RUN}/alpha/notes/keep.txt`, 'mine\n')

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, `.construct/daemon/${RUN}/alpha/notes/keep.txt`)).toBe(true)
  })

  it('keeps a directory that is not a run id beside a run directory', async () => {
    const dir = await attached()
    writeEvidence(dir)
    write(dir, '.construct/daemon/notes/a/b.md', 'mine\n')

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, '.construct/daemon/notes/a/b.md')).toBe(true)
    expect(exists(dir, `.construct/daemon/${RUN}`)).toBe(false)
  })

  it('keeps a run-id-shaped entry that is a file and removes the run directories beside it', async () => {
    const dir = await attached()
    writeEvidence(dir)
    write(dir, '.construct/daemon/20261028T101010124Z-1', 'a file\n')

    await askDetach(ui, { dir, yes: true })

    expect(exists(dir, '.construct/daemon/20261028T101010124Z-1')).toBe(true)
    expect(exists(dir, `.construct/daemon/${RUN}`)).toBe(false)
  })
})

describe('daemon-run.mjs refusals', () => {
  const SUCCESS_KILLED = 'process.kill(process.pid, \'SIGKILL\')\n'

  function killedBySignal(root: string, command: 'prepare' | 'objects' | 'success'): void {
    write(root, `${ADAPTER}/${command}.mjs`, SUCCESS_KILLED)
    const adapterFile = path.join(root, ADAPTER, 'adapter.json')
    const adapter = JSON.parse(readFileSync(adapterFile, 'utf8')) as Record<string, unknown>
    writeFileSync(adapterFile, JSON.stringify({ ...adapter, [command]: `exec ${String(adapter[command])}` }))
  }

  it('records an object whose success command is killed by a signal as unobserved', () => {
    const root = repository(['alpha'])
    killedBySignal(root, 'success')

    const verdict = run(root, `node scripts/construct/daemon-run.mjs verdict ${ADAPTER} ${RUN} alpha --agent daemon:${RUN}:alpha`)

    expect(verdict.exitCode).toBe(0)
    expect(evidenceOf(root, 'alpha')).toMatchObject({ verdict: 'unobserved', line: 'success ended without an exit code: SIGKILL' })
  })

  it('records an object whose prepare is killed by a signal as unobserved and names the signal', () => {
    const root = repository(['alpha'])
    killedBySignal(root, 'prepare')

    const prepared = run(root, `node scripts/construct/daemon-run.mjs prepare ${ADAPTER} ${RUN} alpha`)

    expect(prepared.exitCode).toBe(0)
    expect(evidenceOf(root, 'alpha')).toMatchObject({ verdict: 'unobserved', line: 'prepare ended without an exit code: SIGKILL: ' })
  })

  it('refuses objects whose listing command is killed by a signal and names the signal', () => {
    const root = repository(['alpha'])
    killedBySignal(root, 'objects')

    const listed = run(root, `node scripts/construct/daemon-run.mjs objects ${ADAPTER}`)

    expect(listed.exitCode).toBe(1)
    expect(listed.stderr).toContain('objects ended without an exit code: SIGKILL')
  })

  it('refuses an objects line whose id is not letters, digits, dot, underscore or dash', () => {
    const root = repository(['alpha', '../escape'])

    const listed = run(root, `node scripts/construct/daemon-run.mjs objects ${ADAPTER}`)

    expect(listed.exitCode).toBe(1)
    expect(listed.stderr).toContain('objects line 2 has no id of letters, digits')
    expect(listed.stdout).toBe('')
  })

  it('refuses an objects line that repeats an id', () => {
    const root = repository(['alpha', 'beta', 'alpha'])

    const listed = run(root, `node scripts/construct/daemon-run.mjs objects ${ADAPTER}`)

    expect(listed.exitCode).toBe(1)
    expect(listed.stderr).toContain('objects line 3 repeats the id alpha')
    expect(listed.stdout).toBe('')
  })

  it('refuses objects --run with a value that is not a run id', () => {
    const root = repository(['alpha'])

    const listed = run(root, `node scripts/construct/daemon-run.mjs objects ${ADAPTER} --run ../escape`)

    expect(listed.exitCode).toBe(2)
    expect(listed.stderr).toContain('../escape is not a run id')
    expect(listed.stdout).toBe('')
  })
})

describe('the daemon objects in the cost report', () => {
  it('reads each object\'s agent from evidence.json and reports its transcript tokens', () => {
    const projects = scratch('construct-daemon-projects-')
    const root = scratch('construct-daemon-cost-')
    const runDirectory = path.join(projects, projectKey(root), 'session-1', 'subagents', 'workflows', 'wf-1')
    const label = `daemon:${RUN}:alpha`
    write(runDirectory, 'agent-a1.jsonl', JSON.stringify({ requestId: 'r1', timestamp: '2026-10-28T10:00:00Z', message: { role: 'assistant', usage: { input_tokens: 100, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 10 } } }))
    write(runDirectory, 'agent-a1.meta.json', JSON.stringify({ description: label }))
    write(root, `.construct/daemon/${RUN}/alpha/evidence.json`, JSON.stringify({ object: 'alpha', verdict: 'holds', agent: label }))
    write(root, `.construct/daemon/${RUN}/broken/evidence.json`, JSON.stringify({ object: 'broken', verdict: 'unobserved', agent: null }))
    write(root, `.construct/daemon/${RUN}/torn/evidence.json`, '{')

    const objects = readDaemonObjects(root, projects)

    expect(objects).toEqual([
      { run: RUN, object: 'alpha', verdict: 'holds', agent: label, tokens: 115, steps: [{ step: 'observe', seconds: 0, tokens: 115, models: [{ model: 'unnamed', input: 100, cacheWrite: 5, cacheRead: 1000, output: 10, dollars: null }], dollars: null, unpriced: ['unnamed'] }] },
      { run: RUN, object: 'broken', verdict: 'unobserved', agent: null, tokens: null, steps: [] },
    ])
    const json = costJson({ status: 'empty', runtime: 'claude-code', version: '0', turns: { status: 'not recorded' }, eddies: { status: 'not recorded' }, daemon: objects }, false)
    expect(json.daemon).toEqual(objects)
  })

  it('does not count an evidence.json that parses without a string verdict', () => {
    const projects = scratch('construct-daemon-projects-')
    const root = scratch('construct-daemon-cost-')
    mkdirSync(path.join(projects, projectKey(root)), { recursive: true })
    write(root, `.construct/daemon/${RUN}/missing/evidence.json`, JSON.stringify({ object: 'missing', agent: null }))
    write(root, `.construct/daemon/${RUN}/numeric/evidence.json`, JSON.stringify({ object: 'numeric', verdict: 1, agent: null }))
    write(root, `.construct/daemon/${RUN}/null/evidence.json`, 'null')

    expect(readDaemonObjects(root, projects)).toEqual([])
  })

  it('omits the daemon key of costReport and costJson when no evidence.json exists', () => {
    const projects = scratch('construct-daemon-projects-')
    const root = scratch('construct-daemon-cost-')
    const shiftRoot = scratch('construct-daemon-shift-')
    mkdirSync(path.join(projects, projectKey(root)), { recursive: true })
    mkdirSync(path.join(root, '.construct', 'daemon', RUN, 'alpha'), { recursive: true })

    const report = costReport(root, { bus: UNREAD_BUS, projectsDir: projects, shiftRoot, busPath: path.join(shiftRoot, 'bus.db'), env: {}, version: '0' })

    expect('daemon' in report).toBe(false)
    expect('daemon' in costJson(report, false)).toBe(false)
  })

  it('puts the daemon objects under the daemon key of costReport', () => {
    const projects = scratch('construct-daemon-projects-')
    const root = scratch('construct-daemon-cost-')
    const shiftRoot = scratch('construct-daemon-shift-')
    const label = `daemon:${RUN}:alpha`
    mkdirSync(path.join(projects, projectKey(root)), { recursive: true })
    write(root, `.construct/daemon/${RUN}/alpha/evidence.json`, JSON.stringify({ object: 'alpha', verdict: 'holds', agent: label }))

    const report = costReport(root, { bus: UNREAD_BUS, projectsDir: projects, shiftRoot, busPath: path.join(shiftRoot, 'bus.db'), env: {}, version: '0' })

    expect(report.daemon).toEqual([{ run: RUN, object: 'alpha', verdict: 'holds', agent: label, tokens: null, steps: [] }])
  })
})

describe('the time, tokens and dollars of a daemon run', () => {
  type Tokens = [input: number, cacheWrite: number, cacheRead: number, output: number]
  interface Answer { id?: string, requestId?: string, at: string, model: string, usage: Tokens }

  const OTHER_RUN = '20261028T111111123Z-4343'
  const LABEL = `daemon:${RUN}:alpha`

  function answerLine({ id, requestId, at, model, usage: [input, cacheWrite, cacheRead, output] }: Answer): string {
    const usage = { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: output }
    return JSON.stringify({ requestId, timestamp: `2026-10-28T10:00:${at}Z`, message: { id, role: 'assistant', model, usage } })
  }

  function stepsOfAlpha(agents: Record<string, Answer[]>): ReturnType<typeof readDaemonObjects>[number]['steps'] {
    const root = scratch('construct-daemon-cost-')
    const projects = scratch('construct-daemon-projects-')
    const runDirectory = path.join(projects, projectKey(root), 'session-1', 'subagents', 'workflows', 'wf-1')
    write(root, `.construct/daemon/${RUN}/alpha/evidence.json`, JSON.stringify({ object: 'alpha', verdict: 'triage', agent: LABEL }))
    Object.entries(agents).forEach(([label, answers], index) => {
      write(runDirectory, `agent-a${index}.meta.json`, JSON.stringify({ description: label }))
      write(runDirectory, `agent-a${index}.jsonl`, answers.map(answerLine).join('\n'))
    })
    return readDaemonObjects(root, projects).flatMap(row => row.steps)
  }

  it('the cost of an object names the seconds, tokens per model and dollars of each step', () => {
    const model = 'claude-opus-5'
    const answer: Answer = { id: 'm1', at: '00', model, usage: [1000, 400, 2000, 100] }

    const steps = stepsOfAlpha({
      [`prepare:${RUN}:alpha`]: [answer],
      [LABEL]: [answer, { ...answer, at: '30' }],
      [`verdict:${RUN}:alpha`]: [answer],
      [`triage:${RUN}:alpha`]: [{ ...answer, model: `${model}-20261028` }],
      [`verdict:${OTHER_RUN}:alpha`]: [answer],
    })

    expect(steps.map(({ step, seconds, tokens, unpriced }) => ({ step, seconds, tokens, unpriced }))).toEqual([
      { step: 'prepare', seconds: 0, tokens: 1500, unpriced: [] },
      { step: 'observe', seconds: 30, tokens: 1500, unpriced: [] },
      { step: 'verdict', seconds: 0, tokens: 1500, unpriced: [] },
      { step: 'triage', seconds: 0, tokens: 1500, unpriced: [] },
    ])
    expect(steps[0]?.models).toEqual([{ model, input: 1000, cacheWrite: 400, cacheRead: 2000, output: 100, dollars: steps[0]?.dollars }])
    for (const { dollars } of steps)
      expect(dollars).toBeCloseTo((1000 + 500 + 200 + 500) * 5 / 1e6, 10)
  })

  it('a cache read costs the ratio of its model and a long prompt its own price, answer by answer', () => {
    const dollarsFor = (model: string, ...usages: Tokens[]): number | null | undefined => stepsOfAlpha({ [LABEL]: usages.map((usage, index) => ({ id: `m${index}`, at: '00', model, usage })) })[0]?.dollars

    expect(dollarsFor('claude-opus-5-6', [0, 0, 1e6, 0])).toBeCloseTo(0.2, 10)
    expect(dollarsFor('claude-fable-5-2', [0, 0, 1e6, 0])).toBeCloseTo(0.2, 10)
    expect(dollarsFor('claude-haiku-4-5-20251001', [0, 0, 1e6, 0])).toBeCloseTo(0.1, 10)
    expect(dollarsFor('claude-haiku-5-5', [60_000, 0, 40_000, 0], [60_000, 0, 40_000, 0])).toBeCloseTo(2 * 64_000 * 0.1 / 1e6, 10)
    expect(dollarsFor('claude-haiku-5-5', [60_000, 0, 40_001, 0])).toBeCloseTo((60_000 + 4000.1) * 0.5 / 1e6, 10)
  })

  it('a model without a price gives no dollars and is named', () => {
    const steps = stepsOfAlpha({ [LABEL]: [{ id: 'm1', at: '00', model: 'model-of-nobody', usage: [10, 0, 0, 1] }] })

    expect(steps).toEqual([{ step: 'observe', seconds: 0, tokens: 11, models: [{ model: 'model-of-nobody', input: 10, cacheWrite: 0, cacheRead: 0, output: 1, dollars: null }], dollars: null, unpriced: ['model-of-nobody'] }])
  })

  it('an answer is counted once by its message id, by its request id without one, and names no model when it has no tokens', () => {
    const answer: Answer = { at: '00', model: 'model-of-nobody', usage: [10, 0, 0, 1] }

    const [observed] = stepsOfAlpha({ [LABEL]: [
      { ...answer, id: 'm1', requestId: 'r1' },
      { ...answer, id: 'm1', requestId: 'r2' },
      { ...answer, id: 'm2', requestId: 'r1' },
      { ...answer, requestId: 'r3' },
      { ...answer, requestId: 'r3' },
      { ...answer, id: 'm4', model: 'no-tokens', usage: [0, 0, 0, 0] },
    ] })

    expect(observed).toMatchObject({ tokens: 33, unpriced: ['model-of-nobody'] })
  })

  function stepCost(dollars: number | null, unpriced: string[] = [], step = 'prepare'): Record<string, unknown> {
    return { step, seconds: 2, tokens: 10, models: [], dollars, unpriced }
  }

  function costRow(object: string, verdict: string, steps: unknown[], runId = RUN): Record<string, unknown> {
    return { run: runId, object, verdict, agent: null, tokens: null, steps }
  }

  function constructPrints(root: string, report: unknown): void {
    fakeConstruct(root, `if (process.argv.slice(2).join(' ') !== 'cost --json') process.exit(9)\nconsole.log(${JSON.stringify(JSON.stringify(report))})\n`)
  }

  it('the workflow ends with the cost report and stays done when the cost cannot be read', async () => {
    const root = repository(['alpha'])
    constructPrints(root, { status: 'ok', version: '9', daemon: [costRow('alpha', 'holds', [stepCost(0.1), stepCost(0.2)])] })

    const { result, calls } = await pass(root, {})

    expect(calls.at(-1)?.label).toBe(`report:${RUN}`)
    expect(result).toMatchObject({ status: 'done', cost: { status: 'read', file: `.construct/daemon/${RUN}/cost.json`, verdicts: { holds: { objects: 1, seconds: 4, tokens: 20, dollars: 0.3 } } } })
    expect(result.cost?.notCounted).toContain('objects')

    fakeConstruct(root, 'console.error(\'the records are locked\')\nprocess.exit(1)\n')
    const unread = (await pass(root, {})).result

    expect(unread).toMatchObject({ status: 'done', cost: { status: 'unread', line: 'the cost was not read: construct cost --json exited 1: the records are locked' } })
    expect(unread.objects).toEqual(result.objects)
  })

  it('the workflow stays done when the report agent returns nothing or throws', async () => {
    const root = repository([])
    async function costWhen(report: () => null): Promise<unknown> {
      const { status, cost } = await runWorkflow({ adapter: ADAPTER, run: RUN }, async (prompt, options = {}) => options.label === 'objects' ? run(root, commandOf(prompt)) : report())
      return { status, line: cost?.line }
    }

    expect(await costWhen(() => null)).toEqual({ status: 'done', line: 'the cost was not read: report did not report' })
    expect(await costWhen(() => {
      throw new Error('no budget')
    })).toEqual({ status: 'done', line: 'the cost was not read: no budget' })
  })

  it('report keeps the rows of its run and gives null for a sum with an unknown part', () => {
    const root = repository([])
    const rows = [costRow('alpha', 'holds', [stepCost(0.5)]), costRow('beta', 'false', [stepCost(0.5), stepCost(null, ['model-of-nobody'])]), costRow('gamma', 'unobserved', [])]
    constructPrints(root, { status: 'ok', version: '9', daemon: [...rows, costRow('alpha', 'holds', [stepCost(7)], OTHER_RUN)] })
    mkdirSync(path.join(root, '.construct/daemon', RUN), { recursive: true })

    const { verdicts } = JSON.parse(run(root, `node scripts/construct/daemon-run.mjs report ${RUN}`).stdout) as { verdicts: unknown }

    expect(verdicts).toEqual({
      holds: { objects: 1, seconds: 2, tokens: 10, dollars: 0.5, unpriced: [], uncounted: [] },
      false: { objects: 1, seconds: 4, tokens: 20, dollars: null, unpriced: ['model-of-nobody'], uncounted: [] },
      unobserved: { objects: 1, seconds: null, tokens: null, dollars: null, unpriced: [], uncounted: ['gamma'] },
    })
    expect(JSON.parse(readFileSync(path.join(root, '.construct/daemon', RUN, 'cost.json'), 'utf8'))).toEqual({ run: RUN, verdicts, notCounted: ['objects', 'report'], objects: rows })
  })

  it('report gives null and names the object when a step that ran was not read', () => {
    const root = repository([])
    const agent = 'daemon:agent'
    const row = (object: string, verdict: string, steps: string[]): Record<string, unknown> => ({ ...costRow(object, verdict, steps.map(step => stepCost(0.01, [], step))), agent })
    constructPrints(root, { status: 'ok', version: '9', daemon: [
      row('whole', 'holds', ['prepare', 'observe', 'verdict']),
      row('no-observe', 'false', ['prepare', 'verdict']),
      row('no-prepare', 'false', ['observe', 'verdict']),
      row('no-end', 'false', ['prepare', 'observe']),
      row('closed', 'unobserved', ['prepare', 'observe', 'unobserved']),
      row('no-triage', 'triage', ['prepare', 'observe', 'verdict']),
    ] })
    mkdirSync(path.join(root, '.construct/daemon', RUN), { recursive: true })

    const { verdicts } = JSON.parse(run(root, `node scripts/construct/daemon-run.mjs report ${RUN}`).stdout) as { verdicts: unknown }

    const counted = { objects: 1, seconds: 6, tokens: 30, dollars: 0.03, unpriced: [], uncounted: [] }
    const unknown = { seconds: null, tokens: null, dollars: null, unpriced: [] }
    expect(verdicts).toEqual({
      holds: counted,
      false: { objects: 3, ...unknown, uncounted: ['no-observe', 'no-prepare', 'no-end'] },
      unobserved: counted,
      triage: { objects: 1, ...unknown, uncounted: ['no-triage'] },
    })
  })

  it('report refuses a cost it cannot use and says why', () => {
    const root = repository([])
    const report = (runId = RUN): ReturnType<typeof run> => run(root, `node scripts/construct/daemon-run.mjs report ${runId}`)

    expect(report('../elsewhere').exitCode).toBe(2)
    expect(report()).toMatchObject({ exitCode: 1, stderr: `the run ${RUN} has no directory in .construct/daemon\n` })
    mkdirSync(path.join(root, '.construct/daemon', RUN), { recursive: true })
    constructPrints(root, { status: 'unsupported', version: '9' })
    expect(report().stderr).toBe(`construct cost --json names no object of the run ${RUN}, status unsupported\n`)
    constructPrints(root, { status: 'ok', version: '0.1', daemon: [{ run: RUN, object: 'alpha', verdict: 'holds' }] })
    expect(report().stderr).toContain('construct 0.1 is older than this script')
    fakeConstruct(root, 'console.log(\'not json\')\n')
    expect(report().stderr).toBe('construct cost --json printed no JSON: not json\n')
    const missing = spawnSync(process.execPath, ['scripts/construct/daemon-run.mjs', 'report', RUN], { cwd: root, encoding: 'utf8', env: { PATH: '' } })
    expect(missing.status).toBe(1)
    expect(missing.stderr).toMatch(/^construct cost --json exited 127: .*construct: /)
    expect(existsSync(path.join(root, '.construct/daemon', RUN, 'cost.json'))).toBe(false)
  })
})

const LAB_SCRIPT = path.join(REPO_ROOT, 'scripts/construct/browser-lab.mjs')

interface HandsCall {
  cwd: string
  args: string[]
}

interface HandsLab {
  root: string
  base: string
  calls: () => HandsCall[]
  hands: (...argv: string[]) => { status: number | null, stdout: string, stderr: string }
}

const SELECTORS_READ = [{ selector: '#total', count: 1, value: '17' }]

function handsLab({ failClose = false } = {}): HandsLab {
  const root = realpathSync(scratch('construct-hands-root-'))
  const cachedModules = '.construct/browser-lab/npm-cache/_npx/cached/node_modules'
  const record = path.join(root, 'calls.jsonl')
  write(root, 'extension/manifest.json', '{"manifest_version":3,"name":"sample","version":"1.0.0"}\n')
  write(root, 'base-profile/Default/Preferences', '{}\n')
  write(root, `${cachedModules}/@playwright/cli/package.json`, '{"version":"0.1.17"}\n')
  write(root, `${cachedModules}/.bin/playwright-cli`, [
    '#!/usr/bin/env node',
    'const fs = require(\'node:fs\')',
    'const args = process.argv.slice(2)',
    `fs.appendFileSync(${JSON.stringify(record)}, \`\${JSON.stringify({ cwd: process.cwd(), args })}\\n\`)`,
    'if (args.includes(\'--raw\')) {',
    `  console.log(${JSON.stringify(JSON.stringify(SELECTORS_READ))})`,
    '  process.exit(0)',
    '}',
    'if (args[0] !== \'install-browser\') {',
    '  fs.mkdirSync(\'.playwright-cli\', { recursive: true })',
    '  fs.appendFileSync(\'.playwright-cli/console-1.log\', \'[LOG] \' + args.filter(arg => arg !== \'--config\' && !arg.endsWith(\'hands.config.json\')).join(\' \') + \'\\n\')',
    '}',
    `if (args.includes('close') && fs.existsSync(${JSON.stringify(path.join(root, 'fail-close'))})) process.exit(1)`,
    'console.log(\'ok\')',
    '',
  ].join('\n'))
  if (failClose)
    write(root, 'fail-close', '')
  const env = { ...process.env, HOME: root }
  return {
    root,
    base: path.join(root, 'base-profile'),
    calls: () => existsSync(record)
      ? readFileSync(record, 'utf8').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as HandsCall).filter(call => call.args[0] !== 'install-browser')
      : [],
    hands: (...argv) => {
      const ran = spawnSync(process.execPath, [LAB_SCRIPT, 'hands', '--extension', path.join(root, 'extension'), ...argv], { cwd: root, encoding: 'utf8', env })
      return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr }
    },
  }
}

function userDataDirectory(call: HandsCall): string {
  const config = JSON.parse(readFileSync(call.args[1] as string, 'utf8')) as { browser: { userDataDir: string } }
  return config.browser.userDataDir
}

describe('the hands core of the browser lab', () => {
  it('hands takes --profile-from and copies the base profile per object', () => {
    const lab = handsLab()

    const first = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const second = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'open', 'http://x')

    expect(first.status, first.stderr).toBe(0)
    expect(second.status, second.stderr).toBe(0)
    const [profileA, profileB] = lab.calls().map(userDataDirectory) as [string, string]
    expect(profileA).not.toBe(profileB)
    for (const profile of [profileA, profileB]) {
      expect(profile).not.toBe(lab.base)
      expect(existsSync(path.join(profile, 'Default/Preferences'))).toBe(true)
    }
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')
    expect(existsSync(profileA)).toBe(false)
    expect(existsSync(profileB)).toBe(true)
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'close')
    expect(existsSync(profileB)).toBe(false)
    expect(existsSync(path.join(lab.base, 'Default/Preferences'))).toBe(true)
  })

  it('each object gets its own hands session and the extension config whatever the position of -s', () => {
    const lab = handsLab()

    const positions: [string, string[]][] = [['a', ['-s', 'a', 'open', 'http://x']], ['b', ['open', '-s', 'b', 'http://x']], ['c', ['-s=c', 'open', 'http://x']]]
    for (const [object, argv] of positions) {
      const ran = lab.hands('--profile-from', lab.base, '--evidence', `evidence/${object}`, '--', ...argv)
      expect(ran.status, ran.stderr).toBe(0)
      lab.hands('--profile-from', lab.base, '--evidence', `evidence/${object}`, '--', '-s', object, 'close')
    }

    const calls = lab.calls()
    const opens = calls.filter(call => call.args.includes('open'))
    expect(opens.map(call => call.args[0])).toEqual(['--config', '--config', '--config'])
    expect(opens.map(call => call.args.slice(2))).toEqual(positions.map(([, argv]) => argv))
    expect(calls.filter(call => call.args.includes('close')).map(call => call.args[0])).toEqual(['-s', '-s', '-s'])
  })

  it('hands runs under the object evidence directory and leaves no .playwright-cli in the root', () => {
    const lab = handsLab()

    const ran = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')

    expect(ran.status, ran.stderr).toBe(0)
    expect(lab.calls().map(call => call.cwd)).toEqual([path.join(lab.root, 'evidence/a')])
    expect(existsSync(path.join(lab.root, '.playwright-cli'))).toBe(false)
    expect(existsSync(path.join(lab.root, 'evidence/a/.playwright-cli'))).toBe(true)
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')
  })

  it('close writes the full console stream of the hands session into console.json', () => {
    const lab = handsLab()
    const consoleFile = path.join(lab.root, 'evidence/a/console.json')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'click', 'e1')
    expect(existsSync(consoleFile)).toBe(false)

    const closed = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')

    expect(closed.status, closed.stderr).toBe(0)
    expect(JSON.parse(readFileSync(consoleFile, 'utf8'))).toEqual({
      session: 'a',
      console: ['[LOG] -s a open http://x', '[LOG] -s a click e1', '[LOG] -s a close'],
    })
  })

  it('hands with a digest prints the summary and leaves the raw output in the evidence directory', () => {
    const lab = handsLab()
    const hands = (...argv: string[]): ReturnType<HandsLab['hands']> => lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', ...argv)
    hands('--', '-s', 'a', 'open', 'http://x')
    const [profile] = lab.calls().map(userDataDirectory) as [string]
    const config = JSON.parse(readFileSync(path.join(profile, 'hands.config.json'), 'utf8')) as { browser: { initPage: string[] } }
    expect(config.browser.initPage.map(script => existsSync(script))).toEqual([true])
    const sent = { at: '2026-12-28T00:00:00.000Z', method: 'POST', url: 'http://x/order', status: null, failed: null, body: 'item=<4 chars>' }
    const dialog = { at: '2026-12-28T00:00:01.000Z', dialog: 'alert', message: 'Saved' }
    write(profile, 'hands.journal.jsonl', [{ id: '1', ...sent }, { id: '1', status: 302 }, dialog].map(entry => `${JSON.stringify(entry)}\n`).join(''))
    write(lab.root, 'evidence/a/.playwright-cli/console-2.log', '[     12ms] [LOG] tick\n[    900ms] [LOG] tick\n')

    const digested = hands('--digest', '#total', '--', '-s', 'a', 'click', 'e1')

    expect(digested.status, digested.stderr).toBe(0)
    const { raw, ...digest } = JSON.parse(digested.stdout) as { raw: string, [key: string]: unknown }
    expect(digest).toMatchObject({
      selectors: SELECTORS_READ,
      console: [{ line: '[LOG] -s a open http://x', count: 1 }, { line: '[LOG] -s a click e1', count: 1 }, { line: '[LOG] tick', count: 2 }],
      dialogs: [dialog],
      requests: [{ line: 'POST http://x/order 302 item=<4 chars>', count: 1 }],
    })
    expect(digest).not.toHaveProperty('output')
    expect(path.dirname(raw)).toBe(path.join(lab.root, 'evidence/a'))
    expect(readFileSync(raw, 'utf8')).toBe('ok\n')
    const read = lab.calls().at(-1)?.args ?? []
    expect(read.slice(0, 4)).toEqual(['-s', 'a', '--raw', 'eval'])
    expect(read[4]).toContain('["#total"]')

    const closed = hands('--', '-s', 'a', 'close')

    expect(closed.status, closed.stderr).toBe(0)
    expect(JSON.parse(readFileSync(path.join(lab.root, 'evidence/a/network.json'), 'utf8'))).toEqual({ session: 'a', requests: [{ ...sent, status: 302 }] })
  })

  it('a digest with no record of an open runs nothing', () => {
    const lab = handsLab()

    const refused = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--digest', '#total', '--', '-s', 'a', 'snapshot')

    expect(refused.status).toBe(127)
    expect(refused.stderr).toContain('nothing was run')
    expect(lab.calls()).toEqual([])
  })

  it('a failed close writes no network.json and keeps none of an earlier session', () => {
    const lab = handsLab({ failClose: true })
    write(lab.root, 'evidence/a/network.json', '{"session":"a","requests":[{"url":"http://earlier/"}]}\n')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')

    expect(lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close').status).toBe(127)
    expect(existsSync(path.join(lab.root, 'evidence/a/network.json'))).toBe(false)
  })

  it('hands without --evidence names no page script', () => {
    const lab = handsLab()
    const profile = path.join(lab.root, 'profile')

    const opened = lab.hands('--profile', profile, '--', 'open', 'http://x')

    expect(opened.status, opened.stderr).toBe(0)
    expect(JSON.parse(readFileSync(path.join(profile, 'hands.config.json'), 'utf8')).browser).not.toHaveProperty('initPage')
    expect(existsSync(path.join(profile, 'hands.page.cjs'))).toBe(false)
  })

  it('a profile copy left by a session that never closed is swept', () => {
    const lab = handsLab()
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const [abandoned] = lab.calls().map(userDataDirectory) as [string]
    const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000)
    utimesSync(path.join(abandoned, 'hands.config.json'), sevenHoursAgo, sevenHoursAgo)

    const next = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'open', 'http://x')

    expect(next.status, next.stderr).toBe(0)
    expect(existsSync(abandoned)).toBe(false)
    const current = userDataDirectory(lab.calls().at(-1) as HandsCall)
    expect(existsSync(current)).toBe(true)
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'close')
  })

  it('a profile copy whose session is still active is not swept', () => {
    const lab = handsLab()
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const [active] = lab.calls().map(userDataDirectory) as [string]

    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'open', 'http://x')

    expect(existsSync(active)).toBe(true)
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/b', '--', '-s', 'b', 'close')
  })

  it('close reads only the console logs of its own run', () => {
    const lab = handsLab()
    write(lab.root, 'evidence/a/.playwright-cli/console-0.log', '[LOG] an earlier run\n')
    const consoleFile = path.join(lab.root, 'evidence/a/console.json')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')

    const closed = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')

    expect(closed.status, closed.stderr).toBe(0)
    expect(JSON.parse(readFileSync(consoleFile, 'utf8'))).toEqual({
      session: 'a',
      console: ['[LOG] -s a open http://x', '[LOG] -s a close'],
    })
  })

  it('a failed close writes no console.json', () => {
    const lab = handsLab({ failClose: true })
    write(lab.root, 'evidence/a/console.json', '{"session":"a","console":["[LOG] an earlier run"]}\n')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')

    const closed = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')

    expect(closed.status).toBe(127)
    expect(closed.stderr).toContain('hands failed: exit 1')
    expect(existsSync(path.join(lab.root, 'evidence/a/console.json'))).toBe(false)
  })

  it('a close retried after a failed close still reads only the console logs of its own run', () => {
    const lab = handsLab({ failClose: true })
    write(lab.root, 'evidence/a/.playwright-cli/console-0.log', '[LOG] an earlier run\n')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const [profile] = lab.calls().map(userDataDirectory) as [string]
    expect(lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close').status).toBe(127)
    expect(existsSync(profile)).toBe(true)
    rmSync(path.join(lab.root, 'fail-close'))

    const retried = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')

    expect(retried.status, retried.stderr).toBe(0)
    expect(JSON.parse(readFileSync(path.join(lab.root, 'evidence/a/console.json'), 'utf8'))).toEqual({
      session: 'a',
      console: ['[LOG] -s a open http://x', '[LOG] -s a close', '[LOG] -s a close'],
    })
    expect(existsSync(profile)).toBe(false)
  })

  it('a close with no record of its open refuses and writes no console.json', () => {
    const lab = handsLab()
    write(lab.root, 'evidence/a/.playwright-cli/console-0.log', '[LOG] an earlier run\n')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const [profile] = lab.calls().map(userDataDirectory) as [string]
    rmSync(path.join(profile, 'hands.console-before.json'))

    const closed = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')

    expect(closed.status).toBe(127)
    expect(closed.stderr).toContain('no record of the console logs')
    expect(existsSync(path.join(lab.root, 'evidence/a/console.json'))).toBe(false)
    expect(existsSync(profile)).toBe(false)
  })

  it('a session idle for longer than the sweep keeps its own copy and its record of the open', () => {
    const lab = handsLab()
    write(lab.root, 'evidence/a/.playwright-cli/console-0.log', '[LOG] an earlier run\n')
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')
    const [profile] = lab.calls().map(userDataDirectory) as [string]
    const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000)
    utimesSync(path.join(profile, 'hands.config.json'), sevenHoursAgo, sevenHoursAgo)

    const resumed = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'click', 'e1')

    expect(resumed.status, resumed.stderr).toBe(0)
    expect(existsSync(path.join(profile, 'hands.console-before.json'))).toBe(true)
    lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')
    expect(JSON.parse(readFileSync(path.join(lab.root, 'evidence/a/console.json'), 'utf8')).console).toEqual(['[LOG] -s a open http://x', '[LOG] -s a click e1', '[LOG] -s a close'])
  })

  it('a stale copy the sweep cannot remove does not stop the hands run', () => {
    const lab = handsLab()
    const stuck = path.join(realpathSync(tmpdir()), `browser-lab-hands-stuck-${path.basename(lab.root)}`)
    write(stuck, 'locked/file', 'x')
    const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000)
    utimesSync(stuck, sevenHoursAgo, sevenHoursAgo)
    chmodSync(path.join(stuck, 'locked'), 0o555)
    try {
      const ran = lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'open', 'http://x')

      expect(ran.status, ran.stderr).toBe(0)
      expect(existsSync(path.join(stuck, 'locked/file'))).toBe(true)
      lab.hands('--profile-from', lab.base, '--evidence', 'evidence/a', '--', '-s', 'a', 'close')
    }
    finally {
      chmodSync(path.join(stuck, 'locked'), 0o755)
      rmSync(stuck, { recursive: true, force: true })
    }
  })
})
