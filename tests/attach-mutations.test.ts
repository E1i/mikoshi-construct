import type { AttachOptions } from '../src/commands/attach/index.js'
import type { AttachRecord } from '../src/commands/attach/record.js'
import type { MutationsRun } from '../src/presets/index.js'
import type { Prompter } from '../src/ui/prompts.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { EXCLUDE_FILE, readAttachRecord, readExcludeBlockPaths, runAttach, runAttachUpgrade, SETTINGS_FILE } from '../src/commands/attach/index.js'
import { ATTACH_RECORD_FILE, MUTATIONS_WORKFLOW_FILE, writeAttachRecord } from '../src/commands/attach/record.js'
import { askDetach } from '../src/commands/detach/index.js'
import { mutationsOf, sha256 } from '../src/manifest.js'
import { createUi } from '../src/ui/console.js'
import { PLAIN_LORE } from '../src/ui/lore/index.js'
import { createClackPrompter } from '../src/ui/prompts.js'
import { resolveTheme } from '../src/ui/theme.js'
import { VERSION } from '../src/version.js'
import { useIsolatedHome } from './isolated-home.js'
import { listing } from './repository-listing.js'

const EXISTING_MONOREPO = path.join(import.meta.dirname, 'fixtures/existing-monorepo')
const OLDER_WORKFLOW = 'name: Mutations of an older build\n'
const MINE = 'name: Mine\n'
const ENTER = '\r'
const DOWN = '\x1B[B'

useIsolatedHome()

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' })
}

function porcelain(dir: string): string {
  return git(dir, 'status', '--porcelain', '--untracked-files=all')
}

function repository(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-attach-mutations-'))
  cpSync(EXISTING_MONOREPO, dir, { recursive: true })
  rmSync(path.join(dir, '.github'), { recursive: true, force: true })
  git(dir, 'init', '-q')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

function workflowOf(dir: string): string {
  return readFileSync(path.join(dir, MUTATIONS_WORKFLOW_FILE), 'utf8')
}

function hasWorkflow(dir: string): boolean {
  return existsSync(path.join(dir, MUTATIONS_WORKFLOW_FILE))
}

function writeWorkflow(dir: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, MUTATIONS_WORKFLOW_FILE)), { recursive: true })
  writeFileSync(path.join(dir, MUTATIONS_WORKFLOW_FILE), text)
}

function commitWorkflow(dir: string): void {
  git(dir, 'add', MUTATIONS_WORKFLOW_FILE)
  git(dir, 'commit', '-qm', 'mutations')
}

function recordOf(dir: string): AttachRecord {
  return readAttachRecord(dir)!
}

function answering(run: MutationsRun | undefined, beforeConfirm: () => void = () => {}): { prompter: Prompter, askedWith: MutationsRun[] } {
  const askedWith: MutationsRun[] = []
  return {
    askedWith,
    prompter: {
      preset: () => Promise.resolve(undefined),
      aiTarget: () => Promise.resolve(undefined),
      projectName: () => Promise.resolve(undefined),
      review: () => Promise.resolve(undefined),
      lanes: () => Promise.resolve(3),
      harnessCommand: () => Promise.resolve(null),
      mutations: (initial) => {
        askedWith.push(initial)
        return Promise.resolve(run)
      },
      confirm: () => {
        beforeConfirm()
        return Promise.resolve(true)
      },
    },
  }
}

function listening(): { ui: ReturnType<typeof createUi>, output: () => string } {
  let captured = ''
  return {
    ui: createUi(resolveTheme({ plain: true }), (text) => {
      captured += text
    }),
    output: () => captured,
  }
}

async function attach(dir: string, flags: Partial<AttachOptions> = {}, prompter?: Prompter) {
  const { ui, output } = listening()
  const result = await runAttach(ui, { dir, yes: prompter == null, ...flags }, prompter)
  return { result, output: output() }
}

async function attachedWithCi(flags: Partial<AttachOptions> = {}): Promise<string> {
  const dir = repository()
  expect((await attach(dir, { mutations: 'ci', ...flags })).result.status).toBe('done')
  return dir
}

async function upgrade(dir: string, flags: Partial<AttachOptions> = {}) {
  const { ui, output } = listening()
  const result = await runAttachUpgrade(ui, { dir, yes: true, ...flags })
  return { result, output: output() }
}

async function detach(dir: string) {
  const { ui, output } = listening()
  const result = await askDetach(ui, { dir, yes: true })
  return { result, output: output() }
}

function wroteAnOlderWorkflow(dir: string): void {
  writeWorkflow(dir, OLDER_WORKFLOW)
  const record = recordOf(dir)
  writeAttachRecord(dir, { ...record, files: { ...record.files, [MUTATIONS_WORKFLOW_FILE]: sha256(OLDER_WORKFLOW) } })
}

describe('attach asks about the mutations', () => {
  it('under --yes without the flag attach records off and git sees no new file', async () => {
    const dir = repository()
    const { result } = await attach(dir)
    expect(result.status).toBe('done')
    expect(recordOf(dir).mutations).toEqual({ run: 'off', minutes: 15 })
    expect(hasWorkflow(dir)).toBe(false)
    expect(existsSync(path.join(dir, '.github'))).toBe(false)
    expect(porcelain(dir)).toBe('')
  })

  it('the answer ci leaves one workflow that git sees and says that a person commits it', async () => {
    const dir = repository()
    const head = git(dir, 'rev-parse', 'HEAD')
    const { prompter, askedWith } = answering('ci')
    const { result, output } = await attach(dir, {}, prompter)

    expect(askedWith).toEqual(['off'])
    expect(result.created).toContain(MUTATIONS_WORKFLOW_FILE)
    expect(porcelain(dir)).toBe(`?? ${MUTATIONS_WORKFLOW_FILE}\n`)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(readExcludeBlockPaths(dir).filter(target => target.includes('.github'))).toEqual([])
    expect(output).toContain(PLAIN_LORE.attachMutationsToCommit(MUTATIONS_WORKFLOW_FILE))
    expect(output).toContain(`+ ${MUTATIONS_WORKFLOW_FILE}`)
    expect(recordOf(dir).mutations).toEqual({ run: 'ci', minutes: 15 })
    expect(recordOf(dir).files[MUTATIONS_WORKFLOW_FILE]).toBe(sha256(workflowOf(dir)))
    expect(workflowOf(dir)).toContain(`mikoshi-construct@${VERSION} construct-mutations pr`)
    expect(workflowOf(dir)).toContain('--minutes 15')
  })

  it('the answer off writes no workflow, and a cancelled question writes nothing', async () => {
    const off = repository()
    expect((await attach(off, {}, answering('off').prompter)).result.status).toBe('done')
    expect(recordOf(off).mutations?.run).toBe('off')
    expect(porcelain(off)).toBe('')

    const cancelled = repository()
    expect((await attach(cancelled, {}, answering(undefined).prompter)).result.status).toBe('aborted')
    expect(existsSync(path.join(cancelled, ATTACH_RECORD_FILE))).toBe(false)
  })

  it('the flags answer the question, and the minutes reach the record and the workflow', async () => {
    const dir = repository()
    const { prompter, askedWith } = answering(undefined)
    expect((await attach(dir, { mutations: 'ci', mutationMinutes: '40' }, prompter)).result.status).toBe('done')
    expect(askedWith).toEqual([])
    expect(recordOf(dir).mutations).toEqual({ run: 'ci', minutes: 40 })
    expect(workflowOf(dir)).toContain('--minutes 40')

    const minutesAlone = repository()
    await attach(minutesAlone, { mutationMinutes: '40' })
    expect(recordOf(minutesAlone).mutations).toEqual({ run: 'off', minutes: 40 })
    expect(hasWorkflow(minutesAlone)).toBe(false)
  })

  it('a flag that is not one of the forms is refused and nothing is written', async () => {
    const dir = repository()
    await expect(attach(dir, { mutations: 'local' })).rejects.toThrow(PLAIN_LORE.mutationsRunUnknown('local'))
    for (const mutationMinutes of ['0', '-1', '1.5', '015', 'ten', '', '9007199254740993'])
      await expect(attach(dir, { mutations: 'ci', mutationMinutes }), mutationMinutes).rejects.toThrow(PLAIN_LORE.mutationMinutesInvalid(mutationMinutes))
    expect(existsSync(path.join(dir, ATTACH_RECORD_FILE))).toBe(false)
    expect(porcelain(dir)).toBe('')
  })

  it('a record without the key reads as off', async () => {
    const dir = repository()
    await attach(dir)
    const { mutations, ...before } = recordOf(dir)
    expect(mutations).toBeDefined()
    writeAttachRecord(dir, before)
    expect(mutationsOf(recordOf(dir))).toEqual({ run: 'off', minutes: 15 })
  })

  it('a workflow already there is left as it is, and the record says off', async () => {
    const dir = repository()
    writeWorkflow(dir, MINE)
    commitWorkflow(dir)
    const { result, output } = await attach(dir, { mutations: 'ci' })
    expect(result.created).not.toContain(MUTATIONS_WORKFLOW_FILE)
    expect(workflowOf(dir)).toBe(MINE)
    expect(output).toContain(PLAIN_LORE.attachMutationsHeldTracked(MUTATIONS_WORKFLOW_FILE))
    expect(output).not.toContain(`+ ${MUTATIONS_WORKFLOW_FILE}`)
    expect(recordOf(dir).mutations).toEqual({ run: 'off', minutes: 15 })
    expect(recordOf(dir).files).not.toHaveProperty([MUTATIONS_WORKFLOW_FILE])
    await detach(dir)
    expect(workflowOf(dir)).toBe(MINE)
  })

  it('the way out named for a committed workflow leads to the workflow in one pass', async () => {
    const dir = repository()
    writeWorkflow(dir, MINE)
    commitWorkflow(dir)
    expect((await attach(dir, { mutations: 'ci' })).output).toContain('commit its removal')
    rmSync(path.join(dir, MUTATIONS_WORKFLOW_FILE))
    commitWorkflow(dir)
    expect((await detach(dir)).result.status).toBe('done')
    const again = await attach(dir, { mutations: 'ci' })
    expect(again.output).toContain(PLAIN_LORE.attachMutationsToCommit(MUTATIONS_WORKFLOW_FILE))
    expect(recordOf(dir).mutations?.run).toBe('ci')
  })

  it('a workflow on disk git does not track is only moved aside, and an unreadable index is named', async () => {
    const untracked = repository()
    writeWorkflow(untracked, MINE)
    expect((await attach(untracked, { mutations: 'ci' })).output).toContain(PLAIN_LORE.attachMutationsHeld(MUTATIONS_WORKFLOW_FILE))

    const unread = repository()
    writeWorkflow(unread, MINE)
    git(unread, 'update-index', '--index-version', '4')
    expect((await attach(unread, { mutations: 'ci' })).output).toContain(PLAIN_LORE.attachMutationsHeldUnread(MUTATIONS_WORKFLOW_FILE))
    expect(workflowOf(unread)).toBe(MINE)
  })

  it('the way out named for a workflow under an unreadable index leads to the workflow in one pass', async () => {
    const dir = repository()
    writeWorkflow(dir, MINE)
    commitWorkflow(dir)
    git(dir, 'update-index', '--index-version', '4')
    const { output } = await attach(dir, { mutations: 'ci' })
    expect(output).toContain(PLAIN_LORE.attachMutationsHeldUnread(MUTATIONS_WORKFLOW_FILE))
    const named = /git (update-index --index-version \d)/.exec(output)?.[1]
    expect(named).toBeDefined()
    git(dir, ...named!.split(' '))
    rmSync(path.join(dir, MUTATIONS_WORKFLOW_FILE))
    commitWorkflow(dir)
    expect((await detach(dir)).result.status).toBe('done')
    expect((await attach(dir, { mutations: 'ci' })).output).toContain(PLAIN_LORE.attachMutationsToCommit(MUTATIONS_WORKFLOW_FILE))
    expect(recordOf(dir).mutations?.run).toBe('ci')
  })

  it('the header of the workflow names the record and the command of an attached repository', async () => {
    const dir = await attachedWithCi()
    const header = workflowOf(dir).split('\nname:')[0]!.replaceAll('\n# ', ' ')
    expect(header).toContain('With a construct.json the minutes come from its `mutations`, and `construct sync --apply` brings this file up to it.')
    expect(header).toContain(`Where the construct is only attached, they come from ${ATTACH_RECORD_FILE}, and \`construct attach --upgrade\` renews this file as long as it is not edited.`)
  })

  it('a workflow that appears before the write, or a link that leads nowhere, is left as well', async () => {
    const raced = repository()
    await attach(raced, {}, answering('ci', () => writeWorkflow(raced, MINE)).prompter)
    expect(workflowOf(raced)).toBe(MINE)
    expect(recordOf(raced).mutations?.run).toBe('off')

    const linked = repository()
    mkdirSync(path.dirname(path.join(linked, MUTATIONS_WORKFLOW_FILE)), { recursive: true })
    symlinkSync('nowhere.yml', path.join(linked, MUTATIONS_WORKFLOW_FILE))
    await attach(linked, { mutations: 'ci' })
    expect(hasWorkflow(linked)).toBe(false)
    expect(recordOf(linked).mutations?.run).toBe('off')
  })
})

describe('attach writes the workflow only where it can stand', () => {
  it('a workflow that cannot be written rolls the whole run back, and attach runs again after the repair', async () => {
    const dir = repository()
    const github = path.join(dir, '.github')
    mkdirSync(github)
    const before = listing(dir)
    const excludeBefore = readFileSync(path.join(dir, EXCLUDE_FILE), 'utf8')
    chmodSync(github, 0o555)
    const { result, output } = await attach(dir, { mutations: 'ci' })
    chmodSync(github, 0o755)

    expect(result).toMatchObject({ status: 'refused', refusal: 'mutations-unwritable', created: [] })
    expect(output).toContain(PLAIN_LORE.attachMutationsUnwritable(MUTATIONS_WORKFLOW_FILE, '').what)
    expect(output).toContain('EACCES')
    expect(output).toContain(PLAIN_LORE.attachRolledBack(result.rolledBack.length))
    expect(listing(dir)).toEqual(before)
    expect(readFileSync(path.join(dir, EXCLUDE_FILE), 'utf8')).toBe(excludeBefore)
    expect((await attach(dir, { mutations: 'ci' })).result.status).toBe('done')
    expect(hasWorkflow(dir)).toBe(true)
  })

  it('settings that turn unreadable before the write take the workflow back as well', async () => {
    const dir = repository()
    const { prompter } = answering('ci', () => {
      mkdirSync(path.join(dir, '.claude'), { recursive: true })
      writeFileSync(path.join(dir, SETTINGS_FILE), '{ nope')
    })
    expect((await attach(dir, {}, prompter)).result).toMatchObject({ status: 'refused', refusal: 'settings-unreadable' })
    expect(existsSync(path.join(dir, '.github'))).toBe(false)
  })

  it('a .github that is a file leaves the repository attached with off, and detach takes it back', async () => {
    const dir = repository()
    writeFileSync(path.join(dir, '.github'), 'mine\n')
    const before = listing(dir)
    const { result, output } = await attach(dir, { mutations: 'ci' })
    expect(result.status).toBe('done')
    expect(output).toContain(PLAIN_LORE.attachMutationsNotPlain(MUTATIONS_WORKFLOW_FILE))
    expect(recordOf(dir).mutations?.run).toBe('off')
    expect((await detach(dir)).result.status).toBe('done')
    expect(listing(dir)).toEqual(before)
  })

  it('a linked workflows directory is named as the cause, not a workflow that is not there', async () => {
    const dir = repository()
    const outside = mkdtempSync(path.join(tmpdir(), 'construct-linked-workflows-'))
    mkdirSync(path.join(dir, '.github'))
    symlinkSync(outside, path.join(dir, '.github/workflows'))
    const { output } = await attach(dir, { mutations: 'ci' })
    expect(output).toContain(PLAIN_LORE.attachMutationsNotPlain(MUTATIONS_WORKFLOW_FILE))
    expect(output).not.toContain(PLAIN_LORE.attachMutationsHeld(MUTATIONS_WORKFLOW_FILE))
    expect(output).not.toContain(`+ ${MUTATIONS_WORKFLOW_FILE}`)
    expect(listing(outside)).toEqual([])
    expect(recordOf(dir).mutations?.run).toBe('off')
  })

  it('a workflow git tracks and the disk lacks is left to git', async () => {
    const dir = repository()
    writeWorkflow(dir, MINE)
    commitWorkflow(dir)
    rmSync(path.join(dir, MUTATIONS_WORKFLOW_FILE))
    const { result, output } = await attach(dir, { mutations: 'ci' })
    expect(result.created).not.toContain(MUTATIONS_WORKFLOW_FILE)
    expect(output).toContain(PLAIN_LORE.attachMutationsTracked(MUTATIONS_WORKFLOW_FILE))
    expect(hasWorkflow(dir)).toBe(false)
    expect(porcelain(dir)).toBe(` D ${MUTATIONS_WORKFLOW_FILE}\n`)
    expect(recordOf(dir).mutations?.run).toBe('off')
    expect(recordOf(dir).files).not.toHaveProperty([MUTATIONS_WORKFLOW_FILE])
  })

  it('an index that cannot be read leaves the workflow unwritten and says why', async () => {
    const dir = repository()
    git(dir, 'update-index', '--index-version', '4')
    const { output } = await attach(dir, { mutations: 'ci' })
    expect(output).toContain(PLAIN_LORE.attachMutationsIndexUnreadable(MUTATIONS_WORKFLOW_FILE))
    expect(hasWorkflow(dir)).toBe(false)
    expect(recordOf(dir).mutations?.run).toBe('off')
  })

  it('off GitHub attach neither asks nor writes, and says why', async () => {
    const asked = repository()
    git(asked, 'remote', 'add', 'origin', 'https://gitlab.com/o/r.git')
    const { prompter, askedWith } = answering('ci')
    const inTerminal = await attach(asked, {}, prompter)
    expect(askedWith).toEqual([])

    const flagged = repository()
    git(flagged, 'remote', 'add', 'origin', 'https://gitlab.com/o/r.git')
    const byFlag = await attach(flagged, { mutations: 'ci', mutationMinutes: '40' })
    expect(recordOf(flagged).mutations).toEqual({ run: 'off', minutes: 40 })

    for (const [dir, { result, output }] of [[asked, inTerminal], [flagged, byFlag]] as const) {
      expect(result.status).toBe('done')
      expect(output).toContain(PLAIN_LORE.attachMutationsOffGitHub('gitlab.com'))
      expect(output).not.toContain(PLAIN_LORE.attachMutationsToCommit(MUTATIONS_WORKFLOW_FILE))
      expect(recordOf(dir).mutations?.run).toBe('off')
      expect(porcelain(dir)).toBe('')
    }
  })
})

describe('the question in the terminal', () => {
  async function pressing(keys: string): Promise<{ answer: MutationsRun | undefined, rendered: string }> {
    const input = new PassThrough()
    const output = new PassThrough()
    let rendered = ''
    output.setEncoding('utf8')
    output.on('data', (chunk: string) => {
      rendered += chunk
    })
    output.once('data', () => queueMicrotask(() => input.write(keys)))
    const answer = await createClackPrompter(PLAIN_LORE, { input, output }).mutations('off')
    return { answer, rendered }
  }

  it('offers off first and chosen, and ci below it', async () => {
    const { answer, rendered } = await pressing(ENTER)
    expect(answer).toBe('off')
    expect(rendered).toContain(PLAIN_LORE.askMutations)
    expect((await pressing(`${DOWN}${ENTER}`)).answer).toBe('ci')
  })
})

describe('detach and the mutations workflow', () => {
  it('detach removes the workflow while it is as written and leaves an edited one', async () => {
    const asWritten = await attachedWithCi()
    const { result } = await detach(asWritten)
    expect(result.removed).toContain(MUTATIONS_WORKFLOW_FILE)
    expect(existsSync(path.join(asWritten, '.github'))).toBe(false)
    expect(porcelain(asWritten)).toBe('')

    const edited = await attachedWithCi()
    writeWorkflow(edited, MINE)
    const left = await detach(edited)
    expect(left.result.status).toBe('done')
    expect(left.result.removed).not.toContain(MUTATIONS_WORKFLOW_FILE)
    expect(left.output).toContain(PLAIN_LORE.detachEditedStays(MUTATIONS_WORKFLOW_FILE))
    expect(workflowOf(edited)).toBe(MINE)
    expect(existsSync(path.join(edited, ATTACH_RECORD_FILE))).toBe(false)
  })

  it('detach leaves a workflow git tracks and names it', async () => {
    const dir = await attachedWithCi()
    commitWorkflow(dir)
    const { result, output } = await detach(dir)
    expect(result.removed).not.toContain(MUTATIONS_WORKFLOW_FILE)
    expect(output).toContain(PLAIN_LORE.detachAdopted(MUTATIONS_WORKFLOW_FILE))
    expect(hasWorkflow(dir)).toBe(true)
    expect(porcelain(dir)).toBe('')
  })
})

describe('attach --upgrade and the mutations', () => {
  it('refuses both flags and writes nothing', async () => {
    const dir = await attachedWithCi()
    const before = readFileSync(path.join(dir, ATTACH_RECORD_FILE), 'utf8')
    const { result, output } = await upgrade(dir, { mutations: 'off', mutationMinutes: '5' })
    expect(result).toMatchObject({ status: 'refused', refusal: 'upgrade-flags' })
    expect(output).toContain(PLAIN_LORE.attachUpgradeRefusedFlags(['--mutations', '--mutation-minutes']))
    expect(readFileSync(path.join(dir, ATTACH_RECORD_FILE), 'utf8')).toBe(before)
  })

  it('renews a workflow that is as recorded, committed or not, with the recorded minutes', async () => {
    for (const committed of [false, true]) {
      const dir = await attachedWithCi({ mutationMinutes: '40' })
      const installed = workflowOf(dir)
      wroteAnOlderWorkflow(dir)
      if (committed)
        commitWorkflow(dir)
      const { result, output } = await upgrade(dir)
      expect(result.rewritten, String(committed)).toEqual([MUTATIONS_WORKFLOW_FILE])
      expect(workflowOf(dir)).toBe(installed)
      expect(output).toContain(PLAIN_LORE.attachUpgradeMutationsRenewed(MUTATIONS_WORKFLOW_FILE))
      expect(recordOf(dir).mutations).toEqual({ run: 'ci', minutes: 40 })
      expect(recordOf(dir).files[MUTATIONS_WORKFLOW_FILE]).toBe(sha256(installed))
    }
  })

  it('leaves an edited or deleted workflow, says so and keeps the answer', async () => {
    const edited = await attachedWithCi()
    writeWorkflow(edited, MINE)
    const first = await upgrade(edited)
    expect(first.result).toMatchObject({ status: 'done', rewritten: [] })
    expect(first.output).toContain(PLAIN_LORE.attachUpgradeMutationsLeft(MUTATIONS_WORKFLOW_FILE))
    expect(workflowOf(edited)).toBe(MINE)
    expect(recordOf(edited).mutations?.run).toBe('ci')

    const deleted = await attachedWithCi()
    rmSync(path.join(deleted, MUTATIONS_WORKFLOW_FILE))
    await upgrade(deleted)
    expect(hasWorkflow(deleted)).toBe(false)
  })

  it('an older version comes up without calling the workflow a retired carrier, and off stays off', async () => {
    const dir = await attachedWithCi()
    writeAttachRecord(dir, { ...recordOf(dir), attachedVersion: '0.1.0' })
    const { output } = await upgrade(dir)
    expect(output).toContain(PLAIN_LORE.attachUpgraded(VERSION))
    expect(output).not.toContain(MUTATIONS_WORKFLOW_FILE)

    const off = repository()
    await attach(off)
    writeAttachRecord(off, { ...recordOf(off), attachedVersion: '0.1.0' })
    await upgrade(off)
    expect(recordOf(off).mutations?.run).toBe('off')
    expect(porcelain(off)).toBe('')
  })
})
