import type { OwnerWaitRow } from '../../core/card-reads.js'
import type { OwnerInboxBus } from '../../core/inbox.js'
import type { OwnerAnswerBus } from '../../owner/answer-process.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { askedOwnerMoveOf, ownerMoveCommand } from '../../core/owner-commands.js'
import { ANSWER_SESSION, answerWord, ownerAnswerProcess, runOwnerAnswer } from '../../owner/answer-process.js'
import { runOwnerInbox } from '../../owner/inbox.js'

const SCRIPTS = path.join(import.meta.dirname, '../..')
const DECISION_COMMAND = 'cli/decisions-add-root.ts'
const NAMES_THE_DATABASE = /\bnode:sqlite\b|\bDatabaseSync\b/
const NOW = new Date('2026-12-25T10:00:00.000Z')
const CARD = 3161
const WAIT = 'Q7'
const FIRST_REQUEST = 41

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function channelInAScratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-answers-in-memory-'))
  roots.push(root)
  return path.join(root, 'owner-answers')
}

function wordsIn(channel: string): string {
  return readdirSync(channel).filter(file => file.endsWith('.md')).map(file => readFileSync(path.join(channel, file), 'utf8')).join('\n')
}

interface AnswersInMemory {
  bus: OwnerAnswerBus
  asked: { ts: string, session: string, request: Record<string, unknown> }[]
}

function answersInMemory(command: string | null = null): AnswersInMemory {
  const waits = new Map([[WAIT, { id: WAIT, state: 'open', need: command === null ? 'decision' : 'command', card_id: CARD, pr: null } as OwnerWaitRow]])
  const asked: AnswersInMemory['asked'] = []
  return {
    asked,
    bus: {
      answers: {
        openWaitOf: id => waits.get(id) ?? null,
        openWaitsOfCard: card => [...waits.values()].filter(wait => wait.card_id === card),
        askedMoveOf: id => waits.has(id) ? askedOwnerMoveOf(command) : null,
      },
      toWindow: (ts, session, request) => {
        if (request.kind === 'owner.answer' && typeof request.id === 'string')
          waits.delete(request.id)
        return FIRST_REQUEST + asked.push({ ts, session, request }) - 1
      },
      optionSaid: () => null,
    },
  }
}

describe('the answers of the owner are given a repository', () => {
  it('no file of scripts/owner and not the decision command imports node:sqlite', () => {
    const files = [...readdirSync(path.join(SCRIPTS, 'owner')).filter(file => file.endsWith('.ts')).map(file => `owner/${file}`), DECISION_COMMAND]
    expect(files).toEqual(expect.arrayContaining(['owner/answer-process.ts', 'owner/inbox.ts', 'owner/shell-bus.ts', DECISION_COMMAND]))
    expect(files.filter(file => NAMES_THE_DATABASE.test(readFileSync(path.join(SCRIPTS, file), 'utf8')))).toEqual([])
  })

  it('an answer of the owner closes its wait through a repository that has no database behind it', () => {
    const { bus, asked } = answersInMemory()
    const channel = channelInAScratch()
    const out: string[] = []

    expect(runOwnerAnswer([WAIT, 'the', 'second', 'path'], bus, channel, NOW, line => out.push(line))).toBe(0)

    expect(asked).toEqual([{ ts: NOW.toISOString(), session: ANSWER_SESSION, request: { kind: 'owner.answer', id: WAIT, text: 'the second path', from: ANSWER_SOURCE } }])
    expect(bus.answers.openWaitOf(WAIT)).toBeNull()
    expect(wordsIn(channel)).toContain(answerWord(WAIT, 'the second path'))
    expect(out.join('\n')).toContain(`window.request ${FIRST_REQUEST} (owner.answer ${WAIT})`)
  })

  it('an answer to a wait that asks for a move writes the move and then the answer', () => {
    const { bus, asked } = answersInMemory(ownerMoveCommand('stop', CARD))

    expect(runOwnerAnswer([`#${CARD}`, 'stop: a wrong path'], bus, channelInAScratch(), NOW, () => {})).toBe(0)

    expect(asked.map(({ request }) => request)).toEqual([
      { kind: 'owner.stop', card: CARD, reason: 'a wrong path', from: ANSWER_SOURCE },
      { kind: 'owner.answer', card: CARD, text: 'stop: a wrong path', from: ANSWER_SOURCE },
    ])
  })

  it('a session that is not the owner is refused before the bus is opened', () => {
    const err: string[] = []
    const refused = ownerAnswerProcess([WAIT, 'go'], {
      invoker: { card: String(CARD), window: null, session: null },
      withBus: () => {
        throw new Error('the bus was opened')
      },
      now: () => NOW,
      out: () => {},
      err: line => err.push(line),
    })
    expect(refused).toBeGreaterThan(0)
    expect(err).not.toEqual([])
  })

  it('the inbox is printed from a repository in memory', () => {
    const inboxOf = (stale: string | null): OwnerInboxBus => ({ staleLineOf: () => stale, events: () => [] }) as unknown as OwnerInboxBus
    const out: string[] = []

    expect(runOwnerInbox({ inbox: () => inboxOf(null), mergedAt: () => [] }, line => out.push(line))).toBe(0)
    expect(runOwnerInbox({ inbox: () => inboxOf('the projections are behind'), mergedAt: () => [] }, line => out.push(line))).not.toBe(0)
    expect(out).toEqual([expect.stringContaining('the owner inbox is empty'), expect.stringContaining('the projections are behind')])
  })
})
