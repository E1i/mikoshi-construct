import type { OpenPullRequest } from '../../core/repositories/window-watch-repository.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { realTurnWatchDeps } from '../../window/turn-watch.js'
import { STARTER_ACTOR, windowOpenPrs } from '../../window/window-prs.js'
import { claudeClient } from '../client/claude-client.js'

const WINDOW_DIR = path.join(import.meta.dirname, '../../window')
const FILES_OF_THE_WATCH = ['turn-watch.ts', 'turn-watch-root.ts', 'watch-root.ts', 'watch-store.ts', 'watch-holds.ts', 'window-prs.ts', 'watch.ts']
const OWN_CARD = 7
const BEAT = '2026-12-25T10:00:00.000Z'
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function pull(pr: number, started: OpenPullRequest['started']): OpenPullRequest {
  return { pr, cardId: pr - 900, head: `h${pr}`, ci: 'red', cardState: 'running', priority: 'p1', started }
}

describe('the watch of a window is given a repository', () => {
  it('no file of the window watch imports node:sqlite', () => {
    expect(FILES_OF_THE_WATCH.filter(file => !existsSync(path.join(WINDOW_DIR, file)))).toEqual([])
    expect(FILES_OF_THE_WATCH.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(WINDOW_DIR, file), 'utf8')))).toEqual([])
  })

  it('the open pull requests of a window are read through a repository that has no database behind it', () => {
    const byTheWindow = { actor: `${STARTER_ACTOR}s1`, data: {} }
    const openPullRequests = (): OpenPullRequest[] => [
      pull(901, byTheWindow),
      pull(902, { ...byTheWindow, data: { shift: 'shift-1' } }),
      pull(903, { actor: 'worker:launch:s2', data: {} }),
      pull(904, null),
    ]

    expect(windowOpenPrs({ openPullRequests })).toEqual([{ pr: 901, cardId: 1, head: 'h901', ci: 'red', cardState: 'running', priority: 'p1' }])
  })

  it('a turn opens its reads for each question and closes them, and opens none on a missing bus', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'turn-reads-'))
    roots.push(root)
    const bus = path.join(root, 'bus.db')
    const calls: string[] = []
    const turnAt = (busPath: string) => {
      calls.push(`open ${busPath}`)
      return { ownCardWithoutPr: () => OWN_CARD, lastBeat: (session: string) => session === 's1' ? BEAT : null, close: () => void calls.push('close') }
    }
    vi.stubEnv('CONSTRUCT_BUS_DB', bus)
    const deps = realTurnWatchDeps({ turnAt, busWorktreeHome: path.dirname }, claudeClient, {}, Date.now, root)

    expect([deps.ownCard(), deps.lastBeat('s1')]).toEqual([null, null])
    expect(calls).toEqual([])
    writeFileSync(bus, '')
    expect([deps.ownCard(), deps.lastBeat('s1'), deps.lastBeat('s2')]).toEqual([OWN_CARD, BEAT, null])
    expect(calls).toEqual([`open ${bus}`, 'close', `open ${bus}`, 'close', `open ${bus}`, 'close'])
  })
})
