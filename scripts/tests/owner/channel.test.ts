import type { UnreadWord } from '../../owner/channel.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { consumeOwnerWord, OWNER_CHANNEL_HOME, OWNER_ITSELF, OWNER_WORD_TERM_MS, OWNER_WORD_UNREAD_MS, ownerChannelOf, ownerChannelOfBus, SAID_PREFIX, unreadWordsOf, USED_WORD } from '../../owner/channel.js'
import { runOwnerSay as sayWith } from '../../owner/say.js'
import { OWNER_WORD_UNREAD_ALARM, UNREAD_WORDS_ACTOR } from '../../supervisor/alarm-clears.js'
import { QUIET_WAKING_EVENTS } from '../../window/watch.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { Clock, FakeGitHub } from '../bus/github-fake.js'
import { composeBusTickOnTheFake } from '../bus/run-on-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)

function runOwnerSay(args: readonly string[], channel: string, now: Date, out: (line: string) => void): number {
  return sayWith(args, channel, now, out, OWNER_ITSELF)
}

const REPO = path.join(import.meta.dirname, '..', '..', '..')
const HOME = '/Users/owner'
const GLOB = /[*?[{]/
const NOW = new Date('2026-10-23T09:00:00.000Z')

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function channel(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-channel-'))
  roots.push(root)
  return path.join(root, 'answers')
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string')
    return [value]
  if (Array.isArray(value))
    return value.flatMap(stringsOf)
  if (value !== null && typeof value === 'object')
    return Object.values(value).flatMap(stringsOf)
  return []
}

function absolute(entry: string): string {
  return path.isAbsolute(entry) ? entry : `${REPO}${path.sep}${entry}`
}

function covers(allowed: string, home: string): boolean {
  const target = ownerChannelOf(home)
  const expanded = allowed.replace(/^~(?=\/|$)/, home)
  const literal = GLOB.exec(expanded)
  if (literal !== null)
    return target.startsWith(absolute(expanded.slice(0, literal.index)))
  const resolved = path.resolve(REPO, expanded)
  return target === resolved || target.startsWith(`${resolved}${path.sep}`)
}

function coveringEntries(settings: unknown): string[] {
  return stringsOf(settings).filter(entry => entry.includes(OWNER_CHANNEL_HOME) || [homedir(), HOME].some(home => covers(entry, home)))
}

describe('the owner channel', () => {
  it('sandbox allowWrite does not cover the owner channel', () => {
    const covering = ['~/.construct-owner', '~/.construct-owner/answers', '~', path.join(homedir(), '.construct-owner'), homedir(), '~/.construct*', '~/**', `${HOME}/.construct-owner`]
    const apart = ['~/.construct', '~/.construct/*', '~/.construct/**', '.', '/tmp/claude', path.join(homedir(), '.construct'), 'Bash(gh pr merge * --auto *)']
    expect(coveringEntries({ sandbox: { filesystem: { allowWrite: [...covering, ...apart] } } })).toEqual(covering)
    expect(coveringEntries({ sandbox: { filesystem: { writeAllow: ['~/.construct-owner'] } } })).toEqual(['~/.construct-owner'])
    expect(coveringEntries({ sandbox: { write: { allowOnly: ['~'] } }, permissions: { additionalDirectories: [homedir()] } })).toEqual(['~', homedir()])
    expect(coveringEntries({ env: { OWNER: 'echo ~/.construct-owner/answers/x' } })).toEqual(['echo ~/.construct-owner/answers/x'])

    const settings = JSON.parse(readFileSync(path.join(REPO, '.claude', 'settings.json'), 'utf8')) as unknown
    expect(stringsOf(settings).length).toBeGreaterThan(0)
    expect(coveringEntries(settings)).toEqual([])
  })

  it('owner:say writes the text and the time into a new file of the channel', () => {
    const answers = channel()
    const lines: string[] = []
    expect(runOwnerSay(['  Q14: the second path.  '], answers, NOW, line => lines.push(line))).toBe(0)
    const [file] = readdirSync(answers)
    expect(lines).toEqual([`[owner:say] ${path.join(answers, file!)}`])
    expect(readFileSync(path.join(answers, file!), 'utf8')).toBe(`${SAID_PREFIX}${NOW.toISOString()}\nQ14: the second path.\n`)
  })

  it('owner:say takes exactly one non-empty text', () => {
    const answers = channel()
    const lines: string[] = []
    expect(runOwnerSay([], answers, NOW, line => lines.push(line))).toBe(2)
    expect(runOwnerSay(['a', 'b'], answers, NOW, () => {})).toBe(2)
    expect(runOwnerSay(['  '], answers, NOW, () => {})).toBe(2)
    expect(lines).toEqual([`[owner:say] usage: pnpm owner:say "<the owner's words>"`])
  })

  it('a word is consumed once, only as a whole line, never from the time line, and released back on demand', () => {
    const answers = channel()
    runOwnerSay(['first line\nsecond line'], answers, NOW, () => {})
    expect(consumeOwnerWord(answers, 'first', NOW)).toBeNull()
    expect(consumeOwnerWord(answers, `${SAID_PREFIX}${NOW.toISOString()}`, NOW)).toBeNull()
    const word = consumeOwnerWord(answers, 'second line', NOW)
    expect(word).not.toBeNull()
    expect(consumeOwnerWord(answers, 'first line', NOW)).toBeNull()
    expect(readdirSync(answers).every(name => name.endsWith(USED_WORD))).toBe(true)
    expect(word!.release()).toBe(true)
    expect(word!.release()).toBe(false)
    expect(consumeOwnerWord(answers, 'first line', NOW)?.file).toBe(word!.file)
  })

  it('a channel that does not exist holds no word', () => {
    expect(consumeOwnerWord(channel(), 'anything', NOW)).toBeNull()
    expect(unreadWordsOf(channel(), NOW)).toEqual([])
  })

  it('a word is unread from ten minutes after it was said to the end of its term, unless it was used', () => {
    const answers = channel()
    runOwnerSay(['go on 24h\nplease'], answers, NOW, () => {})
    const unreadAfter = (ms: number): UnreadWord[] => unreadWordsOf(answers, new Date(NOW.getTime() + ms))
    const word = { name: path.basename(readdirSync(answers)[0]!, '.md'), said: NOW.toISOString(), text: 'go on 24h\nplease' }

    expect(unreadAfter(OWNER_WORD_UNREAD_MS - 1)).toEqual([])
    expect(unreadAfter(OWNER_WORD_UNREAD_MS)).toEqual([word])
    expect(unreadAfter(OWNER_WORD_TERM_MS)).toEqual([word])
    expect(unreadAfter(OWNER_WORD_TERM_MS + 1)).toEqual([])

    consumeOwnerWord(answers, 'please', NOW)
    expect(unreadAfter(OWNER_WORD_UNREAD_MS)).toEqual([])
  })
})

describe('the bus tick and the owner channel', () => {
  it('an owner word no reader takes reaches the window as unrecognised', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const root = path.dirname(channel())
    const busPath = path.join(root, 'bus.db')
    const answers = ownerChannelOfBus(root, busPath)
    const db = openBus(busPath)
    opened.push(db)
    const clock = new Clock()
    const { busTick } = composeBusTickOnTheFake(db, busPath, new FakeGitHub().client, () => ({ status: 201, headers: {}, body: null }), clock.now, root)
    const said = clock.now().toISOString()
    runOwnerSay(['go on 24h'], answers, clock.now(), () => {})
    const alarms = (type: string): { payload: string }[] => db.prepare('SELECT payload FROM events WHERE type = ? AND actor = ?').all(type, UNREAD_WORDS_ACTOR) as { payload: string }[]
    const tickAfter = (ms: number): void => {
      clock.advance(ms)
      expect(busTick.run()).toMatchObject({ poll: { kind: 'ticked' } })
    }

    tickAfter(TICK_MS)
    expect(alarms(BOARD_ALARM)).toEqual([])

    tickAfter(OWNER_WORD_UNREAD_MS)
    tickAfter(TICK_MS)
    expect(alarms(BOARD_ALARM).map(row => JSON.parse(row.payload) as unknown)).toEqual([{ reason: OWNER_WORD_UNREAD_ALARM, ref: path.basename(readdirSync(answers)[0]!, '.md'), detail: `unrecognised: no reader has taken the owner word "go on 24h", said at ${said}` }])
    expect(QUIET_WAKING_EVENTS).toContain(BOARD_ALARM)
    expect(alarms(BOARD_ALARM_CLEARED)).toEqual([])

    consumeOwnerWord(answers, 'go on 24h', clock.now())
    tickAfter(TICK_MS)
    tickAfter(TICK_MS)
    expect(alarms(BOARD_ALARM_CLEARED)).toHaveLength(1)
    expect(alarms(BOARD_ALARM)).toHaveLength(1)
  })
})
