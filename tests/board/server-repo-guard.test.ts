import type { ShellPort, TerminalServer } from '../../src/commands/board/server.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_FILE, busIdRefused, busPathOfId, HOME_BUS_ID, machineBusPath, repoHome } from '../../scripts/core/layout/bus-path.js'
import { BEARER, BOARD_FILE, busRoutes, PAGE_COOKIE, REPO_PARAMETER, SHELL_PATH, startTerminalServer, TERMINAL_STATUS, TOKEN_PARAMETER } from '../../src/commands/board/server.js'

const OWN = 'own--repo'
const REFUSED = ['../etc', '..--x', 'own--..', 'own--repo/../../x', '/etc/passwd', 'own/repo', 'plain', '', 'own--re po']
const opened: TerminalServer[] = []
const roots: string[] = []

function homeWithBus(): { home: string, owner: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-guard-'))
  roots.push(root)
  const home = path.join(root, 'home')
  mkdirSync(repoHome(home, OWN), { recursive: true })
  writeFileSync(path.join(repoHome(home, OWN), BUS_FILE), '')
  writeFileSync(path.join(repoHome(home, OWN), BOARD_FILE), '<p>own</p>')
  writeFileSync(path.join(root, BOARD_FILE), '<p>outside</p>')
  return { home, owner: path.join(root, 'owner') }
}

function askedShell(): ShellPort & { asked: (string | null | undefined)[] } {
  const asked: (string | null | undefined)[] = []
  return { asked, open: async (repo) => {
    asked.push(repo)
    return { status: 'absent' }
  }, opened: () => false, attach: () => {} }
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map(server => server.close()))
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('a bus id outside ~/.construct is refused', () => {
  it.each(REFUSED)('refuses %j', (id) => {
    const { home } = homeWithBus()
    expect(busIdRefused(home, id)).toBe(true)
    expect(busPathOfId(home, id)).toBeNull()
  })

  it('takes a repository id and the home bus, both inside ~/.construct', () => {
    const { home } = homeWithBus()
    expect(busPathOfId(home, OWN)).toBe(path.join(repoHome(home, OWN), BUS_FILE))
    expect(busPathOfId(home, HOME_BUS_ID)).toBe(machineBusPath(home))
  })

  it('answers 403 to a page, a referer or a shell request naming a refused id, and opens no shell', async () => {
    const { home, owner } = homeWithBus()
    const shell = askedShell()
    const server = await startTerminalServer({ ownerDirectory: owner, port: 0, shell, inSession: () => false, routes: busRoutes(home, OWN, null) })
    opened.push(server)
    const token = readFileSync(server.tokenFile, 'utf8').trim()
    const traversal = '../..'
    const viaAddress = await fetch(`${server.url}/${BOARD_FILE}?${new URLSearchParams({ [TOKEN_PARAMETER]: token, [REPO_PARAMETER]: traversal })}`)
    expect(viaAddress.status).toBe(TERMINAL_STATUS.forbidden)
    expect(await viaAddress.json()).toEqual({ refused: 'repo' })
    const viaReferer = await fetch(`${server.url}/${BOARD_FILE}`, { headers: { cookie: `${PAGE_COOKIE}=${token}`, referer: `${server.url}/${BOARD_FILE}?${REPO_PARAMETER}=${encodeURIComponent(traversal)}` } })
    expect(viaReferer.status).toBe(TERMINAL_STATUS.forbidden)
    const viaShell = await fetch(`${server.url}${SHELL_PATH}?${REPO_PARAMETER}=${encodeURIComponent(traversal)}`, { method: 'POST', headers: { authorization: `${BEARER}${token}` } })
    expect(viaShell.status).toBe(TERMINAL_STATUS.forbidden)
    expect(shell.asked).toEqual([])
  })

  it('hands the chosen id to the shell, and the server\'s own id when the request names none', async () => {
    const { home, owner } = homeWithBus()
    const shell = askedShell()
    const server = await startTerminalServer({ ownerDirectory: owner, port: 0, shell, inSession: () => false, routes: busRoutes(home, OWN, null) })
    opened.push(server)
    const token = readFileSync(server.tokenFile, 'utf8').trim()
    const headers = { authorization: `${BEARER}${token}` }
    await fetch(`${server.url}${SHELL_PATH}?${REPO_PARAMETER}=${HOME_BUS_ID}`, { method: 'POST', headers })
    await fetch(`${server.url}${SHELL_PATH}`, { method: 'POST', headers })
    expect(shell.asked).toEqual([HOME_BUS_ID, OWN])
  })
})
