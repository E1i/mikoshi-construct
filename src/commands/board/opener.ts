import { spawn } from 'node:child_process'
import process from 'node:process'

export const BROWSER_OPENERS: Readonly<Partial<Record<NodeJS.Platform, string>>> = { darwin: 'open', linux: 'xdg-open' }

export const LOOPBACK_PAGE = /^http:\/\/127\.0\.0\.1:\d+\//

export type OpenerSpawn = (program: string, args: string[], options: { stdio: 'ignore', detached: true, shell: false }) => { unref: () => unknown, once: (event: 'error', listener: () => void) => unknown }

export type BrowserOpening = 'opened' | 'no-opener' | 'not-loopback' | 'kept'

export const KEPT_BOARD_VARIABLE = 'CONSTRUCT_BOARD_KEPT'

export function openBrowser(pageUrl: string, platform: NodeJS.Platform = process.platform, spawnOpener: OpenerSpawn = spawn): BrowserOpening {
  if (!LOOPBACK_PAGE.test(pageUrl))
    return 'not-loopback'
  const opener = BROWSER_OPENERS[platform]
  if (opener === undefined)
    return 'no-opener'
  const child = spawnOpener(opener, [pageUrl], { stdio: 'ignore', detached: true, shell: false })
  child.once('error', () => {})
  child.unref()
  return 'opened'
}

export function browserFor(env: NodeJS.ProcessEnv, pageUrl: string, open: (pageUrl: string) => BrowserOpening = openBrowser): BrowserOpening {
  return env[KEPT_BOARD_VARIABLE] === undefined ? open(pageUrl) : 'kept'
}
