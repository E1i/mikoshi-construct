import type { Factory } from '../../contract/factory.js'
import type { Concept } from '../../contract/factory/concepts.js'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { conceptsSection } from '../../contract/factory.js'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { assertNoWordConflict, CONCEPTS, wordConflicts } from '../../contract/factory/concepts.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const THIRTEEN_WORDS_OF_D_1231 = {
  'answer-duties': 'duty',
  'bus-read': 'bus read',
  'ci-reading': 'CI reading',
  'generated-files': 'generated file',
  'git': 'git',
  'handoff-status': 'handoff status',
  'layers': 'layer',
  'live-session': 'live session',
  'owner-commands': 'owner command',
  'owner-decisions': 'decision',
  'pid-liveness': 'pid alive',
  'process-table': 'process table',
  'window-requests': 'window request',
}
const WORDS_OF_THE_SEVEN_ROWS_D_1231_ADDS = {
  card: 'card',
  task: 'task',
  wait: 'wait',
  stop: 'stop',
  lane: 'lane',
  shard: 'shard',
  ghost: 'Ghost',
}

function concept(id: string, word: string): Concept {
  return { id, title: id, owner: `scripts/${id}.ts`, ownerExists: false, ownerExport: null, axis: 'interface', word, detectors: [] }
}

describe('the word column of the concepts table', () => {
  it('every concept holds the word the owner accepted', () => {
    expect(Object.fromEntries(CONCEPTS.map(({ id, word }) => [id, word]))).toEqual({ ...THIRTEEN_WORDS_OF_D_1231, ...WORDS_OF_THE_SEVEN_ROWS_D_1231_ADDS })
  })

  it('two concepts holding one word are red', () => {
    const table = [concept('agents', 'quickhacks'), concept('commands', 'daemon'), concept('daemon-command', 'daemon')]

    expect(wordConflicts(table)).toEqual({ daemon: ['commands', 'daemon-command'] })
    expect(() => assertNoWordConflict(table)).toThrow('daemon is held by commands, daemon-command')
    expect(() => conceptsSection({}, table)).toThrow('daemon is held by commands, daemon-command')
  })

  it('two conflicting words are reported in alphabetical order, each with its holders, in one message', () => {
    const table = [
      concept('agents', 'quickhacks'),
      concept('commands', 'daemon'),
      concept('board-agents', 'quickhacks'),
      concept('daemon-command', 'daemon'),
    ]

    expect(Object.keys(wordConflicts(table))).toEqual(['daemon', 'quickhacks'])
    expect(wordConflicts(table)).toEqual({ daemon: ['commands', 'daemon-command'], quickhacks: ['agents', 'board-agents'] })
    expect(() => assertNoWordConflict(table)).toThrow(new Error('one word per concept: daemon is held by commands, daemon-command; quickhacks is held by agents, board-agents'))
  })

  it('the concepts table holds no word twice', () => {
    expect(wordConflicts(CONCEPTS)).toEqual({})
  })

  it('every concept recorded in contract/factory.json carries its word column', () => {
    const { concepts } = recordedFactory(REPO_ROOT) as Factory

    for (const { id, word } of CONCEPTS)
      expect(concepts[id], id).toHaveProperty('word', word)
  })
})
