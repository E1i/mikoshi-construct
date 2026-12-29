import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { repositoryRoot } from '../../core/layout/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const CLAUDE_ADAPTER = 'scripts/ports/client/claude/'
const TESTS = 'scripts/tests/'
const CODE_FILE = /\.m?ts$|\.mjs$/

const READS_A_TRANSCRIPT: readonly RegExp[] = [
  /client\/claude\/(?:session-journal|transcript|usage-limit|window-presence)\.js/,
  /\b(?:measureOf|startOverheadOf)\b[^\n]+client\/claude\/adapter\.js/,
  /\b(?:clientTranscriptReader|claudeProjectsDir\w*|sessionTokens|cheapForecastOf)\b/,
  /['"`]projects['"`]/,
  /['"`]\.claude\/projects/,
  /hooks\W+eddies-measure\.mjs/,
]

const SRC_MAY_NOT_IMPORT_THE_PORT = 'calls a reader of the product (src/commands/liveness.ts, src/commands/cost), and src may not import the port'

const CLOSED_LIST: Readonly<Record<string, string>> = {
  'scripts/cli/board-page/page-model.ts': SRC_MAY_NOT_IMPORT_THE_PORT,
  'scripts/cli/task-close-root.ts': SRC_MAY_NOT_IMPORT_THE_PORT,
  'scripts/nodes/close/task-close.ts': SRC_MAY_NOT_IMPORT_THE_PORT,
  'scripts/supervisor/session-view.ts': SRC_MAY_NOT_IMPORT_THE_PORT,
  'scripts/contract/json-samples.ts': 'writes a sample transcript for the command samples of the contract and reads none',
  'scripts/release/smoke-client.ts': 'the consumer smoke finds a session by the start of its prompt when the client gave it another id, a search no session of the factory needs; it calls the lookup of the adapter',
}

function readsATranscript(file: string, text: string): boolean {
  return CODE_FILE.test(file) && !file.startsWith(CLAUDE_ADAPTER) && !file.startsWith(TESTS) && READS_A_TRANSCRIPT.some(sign => sign.test(text))
}

function scriptsOfTheRepository(): string[] {
  return readdirSync(path.join(REPO_ROOT, 'scripts'), { recursive: true, encoding: 'utf8' }).map(file => `scripts/${file.split(path.sep).join('/')}`).filter(file => CODE_FILE.test(file))
}

it('outside the Claude adapter no file under scripts reads a client transcript, but for the closed list', () => {
  const readers = scriptsOfTheRepository().filter(file => readsATranscript(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')))
  expect(readers.sort()).toEqual(Object.keys(CLOSED_LIST).sort())
  expect(Object.values(CLOSED_LIST).filter(reason => reason.trim() === '')).toEqual([])
})

it('a planted reader is found by each sign, and the adapter and a test are not', () => {
  const planted = [
    `import { transcriptModel } from '../ports/client/claude/transcript.js'`,
    `import { parseSessionJournal } from '../ports/client/claude/session-journal.js'`,
    `import { usageLimitOf } from '../ports/client/claude/usage-limit.js'`,
    `import { skillsOf } from '../ports/client/claude/window-presence.js'`,
    `import { startOverheadOf } from '../ports/client/claude/adapter.js'`,
    `import { clientTranscriptReader } from '../../src/commands/liveness.js'`,
    `import { sessionTokens } from '../../src/commands/cost/cheap.js'`,
    `path.join(home, '.claude', 'projects', project)`,
    `path.join(root, '.claude', 'hooks', 'eddies-measure.mjs')`,
  ]
  for (const line of planted) {
    expect(readsATranscript('scripts/window/planted.ts', line), line).toBe(true)
    expect(readsATranscript(`${CLAUDE_ADAPTER}planted.ts`, line), line).toBe(false)
    expect(readsATranscript(`${TESTS}planted.test.ts`, line), line).toBe(false)
  }
  expect(readsATranscript('scripts/window/planted.ts', `import { claudeAdapterWith } from '../ports/client/claude/adapter.js'`)).toBe(false)
})
