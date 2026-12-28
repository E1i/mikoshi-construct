import type { TerminalServer } from '../../src/commands/board/server.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_FILE, BUS_FOLDER_FILE, busFolderOf, repoHome } from '../../scripts/core/layout/bus-path.js'
import { BOARD_FILE, busRoutes, currentBusId, NO_SHELL, openOwnerTerminal, PAGE_COOKIE, REPO_PARAMETER, startTerminalServer, TOKEN_PARAMETER } from '../../src/commands/board/server.js'

const ALPHA = 'own--alpha'
const BETA = 'own--beta'
const STAMP = 'board-stamp.js'
const opened: TerminalServer[] = []
const roots: string[] = []

interface Machine { home: string, owner: string, folders: Record<string, string> }

function repositoryFolder(root: string, id: string): string {
  const folder = path.join(root, 'checkouts', id)
  mkdirSync(path.join(folder, '.git'), { recursive: true })
  writeFileSync(path.join(folder, '.git', 'config'), `[remote "origin"]\n\turl = git@github.com:${id.replace('--', '/')}.git\n`)
  return folder
}

function machine(): Machine {
  const root = mkdtempSync(path.join(tmpdir(), 'board-many-'))
  roots.push(root)
  const home = path.join(root, 'home')
  const folders: Record<string, string> = {}
  for (const id of [ALPHA, BETA]) {
    const dir = repoHome(home, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, BUS_FILE), '')
    writeFileSync(path.join(dir, BOARD_FILE), `<p>board of ${id}</p>`)
    writeFileSync(path.join(dir, STAMP), `window.BOARD_STAMP = ${JSON.stringify(id)}`)
    folders[id] = repositoryFolder(root, id)
  }
  return { home, owner: path.join(root, 'owner'), folders }
}

async function started(at: Machine, folder: string): Promise<TerminalServer> {
  const server = await startTerminalServer({ ownerDirectory: at.owner, port: 0, shell: NO_SHELL, inSession: () => false, routes: busRoutes(at.home, currentBusId({}, at.home, folder), null) })
  opened.push(server)
  return server
}

function tokenOf(server: TerminalServer): string {
  return readFileSync(server.tokenFile, 'utf8').trim()
}

async function page(server: TerminalServer, repo: string | null): Promise<string> {
  const query = new URLSearchParams({ [TOKEN_PARAMETER]: tokenOf(server), ...(repo === null ? {} : { [REPO_PARAMETER]: repo }) })
  const reply = await fetch(`${server.url}/${BOARD_FILE}?${query}`)
  return reply.text()
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map(server => server.close()))
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('one board server serves every bus on the machine', () => {
  it('serves the board of the bus the address names, ?repo=A A and ?repo=B B', async () => {
    const at = machine()
    const server = await started(at, at.folders[ALPHA]!)
    expect(await page(server, ALPHA)).toBe(`<p>board of ${ALPHA}</p>`)
    expect(await page(server, BETA)).toBe(`<p>board of ${BETA}</p>`)
    expect(await page(server, null)).toBe(`<p>board of ${ALPHA}</p>`)
  })

  it('serves a script the page loads from the bus its address names, through the referer', async () => {
    const at = machine()
    const server = await started(at, at.folders[ALPHA]!)
    const reply = await fetch(`${server.url}/${STAMP}`, { headers: { cookie: `${PAGE_COOKIE}=${tokenOf(server)}`, referer: `${server.url}/${BOARD_FILE}?${REPO_PARAMETER}=${BETA}` } })
    expect(await reply.text()).toBe(`window.BOARD_STAMP = ${JSON.stringify(BETA)}`)
  })

  it('opens the board of the folder it is run from on a server another repository raised', async () => {
    const at = machine()
    const server = await started(at, at.folders[ALPHA]!)
    const opening = await openOwnerTerminal({}, { ownerDirectory: at.owner, shell: NO_SHELL, inSession: () => false, routes: busRoutes(at.home, currentBusId({}, at.home, at.folders[BETA]!), null) })
    expect(opening.status).toBe('running')
    if (opening.status === 'refused')
      return
    expect(opening.server.url).toBe(server.url)
    expect(new URL(opening.server.pageUrl).searchParams.get(REPO_PARAMETER)).toBe(BETA)
    expect(await (await fetch(opening.server.pageUrl)).text()).toBe(`<p>board of ${BETA}</p>`)
  })

  it('records the folder of the repository it is run from, so the terminal can open there', () => {
    const at = machine()
    expect(busFolderOf(at.home, BETA)).toBeNull()
    expect(currentBusId({}, at.home, at.folders[BETA]!)).toBe(BETA)
    expect(readFileSync(path.join(repoHome(at.home, BETA), BUS_FOLDER_FILE), 'utf8').trim()).toBe(at.folders[BETA])
    expect(busFolderOf(at.home, BETA)).toBe(at.folders[BETA])
  })

  it('does not take a recorded folder that belongs to another repository', () => {
    const at = machine()
    writeFileSync(path.join(repoHome(at.home, BETA), BUS_FOLDER_FILE), `${at.folders[ALPHA]}\n`)
    expect(busFolderOf(at.home, BETA)).toBeNull()
  })
})
