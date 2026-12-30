import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { FACTORY_FOLDERS, FACTORY_NAMED, FACTORY_ROOT, FACTORY_RUNTIME } from '../core/layout/factory-paths.js'
import { knownSiteRatchet } from '../core/layout/known-sites.js'
import { PID_ALIVE } from '../quality/pid-alive.js'

export { beatsLive, SILENT_MS } from '../core/session/cadence.js'

export const KNOWN_LIVENESS_SITES = FACTORY_RUNTIME.knownLivenessSites
export const LIVENESS_JUDGE = FACTORY_RUNTIME.livenessJudge
export const LIVENESS_RULE = FACTORY_NAMED.livenessSites
export const SESSION_LIVENESS = 'scripts/ports/session-liveness.ts'
const PROCESS_PORT = ['scripts/ports/process/posix.ts', 'scripts/ports/process/windows.ts']
const LIVENESS_OWNERS = new Set([LIVENESS_JUDGE, LIVENESS_RULE, SESSION_LIVENESS, PID_ALIVE, ...PROCESS_PORT])

const SCANNED_ROOTS = [FACTORY_ROOT, 'src']
const UNSCANNED = `${FACTORY_FOLDERS.tests[0]}/`
const SCANNED_EXTENSIONS = ['.ts', '.mjs']

export type LivenessKind = 'ps' | 'pid-file' | 'kill' | 'imported-judge' | 'live-session'

export interface LivenessSite {
  file: string
  kind: LivenessKind
}

const PATTERNS: Record<LivenessKind, RegExp> = {
  'ps': /['"`]ps['"`]|['"`]ps\s+-\w|\bpgrep\b/,
  'pid-file': /\.pid['"`]|\bpid[-_]?file\b/i,
  'kill': /(?<![\w.])kill\(|\bprocess\.kill\(|\bchild\w*\.kill\(|['"`]p?kill['"`\s]|\bkillall\b/,
  'imported-judge': /\bimport\s*\{[^}]*\b(?:alive|isAlive)\b[^}]*\}\s*from\b/,
  'live-session': /\b(?:function|const|let)\s+(?:liveSession(?!s\b)\w*|sessionGroupLives|markedSessionRuns|sessionLiveness|isSessionAlive)\b/,
}

export const { sorted: sortedLivenessSites, unrecorded: unrecordedLivenessSites, stale: staleLivenessSites } = knownSiteRatchet<LivenessSite>(site => `${site.file} ${site.kind}`)

export function livenessSites(sources: ReadonlyMap<string, string>): LivenessSite[] {
  return sortedLivenessSites([...sources].filter(([file]) => !LIVENESS_OWNERS.has(file)).flatMap(([file, text]) =>
    (Object.keys(PATTERNS) as LivenessKind[]).filter(kind => PATTERNS[kind].test(text)).map(kind => ({ file, kind }))))
}

function sourcesUnder(root: string, dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.posix.join(dir, entry.name)
    if (entry.isDirectory())
      return `${relative}/` === UNSCANNED ? [] : sourcesUnder(root, relative)
    return SCANNED_EXTENSIONS.some(extension => entry.name.endsWith(extension)) && !entry.name.endsWith('.d.ts') ? [relative] : []
  })
}

export function livenessSources(root: string): Map<string, string> {
  return new Map(SCANNED_ROOTS.flatMap(dir => sourcesUnder(root, dir)).map(file => [file, readFileSync(path.join(root, file), 'utf8')]))
}

export function knownLivenessSites(root: string): LivenessSite[] {
  return JSON.parse(readFileSync(path.join(root, KNOWN_LIVENESS_SITES), 'utf8')) as LivenessSite[]
}
