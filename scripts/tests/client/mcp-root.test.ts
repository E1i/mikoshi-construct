import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_STARTED, PR_OPENED, WINDOW_REQUEST } from '../../core/events/events.js'
import { BRANCH, CARD, dropWorlds, eventsAfterTheSeed, LINE, newWorld, PR, put, QUESTION, run, RUN_TIMEOUT, tool } from './mcp-world.js'

const STUB_CHECK = `import { existsSync } from 'node:fs'\nimport process from 'node:process'\nconsole.log(JSON.stringify({ cwd: process.cwd(), entry: process.argv[2] }))\nif (existsSync('killed'))\n  process.kill(process.pid, 'SIGKILL')\n`
const FACTORY = { 'scripts/ci/prepush-entry.ts': 'export {}\n', 'scripts/core/layout/built-entry.ts': STUB_CHECK, 'construct.json': JSON.stringify({ harness: { command: 'echo the harness and not the pre-push entry' } }) }

afterEach(dropWorlds)

describe('construct-intake mcp over the real calls', () => {
  it('writes the events the three CLI commands write, and pushes the branch of the card', () => {
    const [guest, cli] = [newWorld(FACTORY), newWorld(FACTORY)]

    expect(tool(guest, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    expect(JSON.parse(tool(guest, 'card_rules', { card: CARD }).text)).toMatchObject({ id: CARD, touches: ['docs/x.md', 'src/x.ts'] })
    put(path.join(guest.tree, 'docs/x.md'), 'x\n')
    expect(tool(guest, 'hand_in_evidence', { card: CARD })).toEqual({ isError: false, text: expect.stringContaining(`${PR}`) })
    expect(tool(guest, 'ask_question', { question: QUESTION, card: CARD })).toMatchObject({ isError: false })

    const started = run(cli, 'scripts/cli/task-start-root.ts', [BRANCH, '--card', LINE])
    expect(started.status, started.stderr).toBe(0)
    put(path.join(cli.tree, 'docs/x.md'), 'x\n')
    const opened = run(cli, 'scripts/nodes/launch/tree-pr-cli.ts', [String(CARD), cli.tree])
    expect(opened.status, opened.stdout + opened.stderr).toBe(0)
    const asked = run(cli, 'scripts/window/window-requests-root.ts', ['owner.wait', '--need', 'decision', '--text', QUESTION, '--card', String(CARD)])
    expect(asked.status, asked.stderr).toBe(0)

    const events = eventsAfterTheSeed(guest)
    expect(events.map(event => event.type)).toEqual([CARD_STARTED, PR_OPENED, WINDOW_REQUEST])
    expect(events.at(-1)!.payload).toEqual({ kind: 'owner.wait', need: 'decision', text: QUESTION, card: CARD })
    expect(events).toEqual(eventsAfterTheSeed(cli))
    expect(execFileSync('git', ['-C', guest.origin, 'show', `${BRANCH}:docs/x.md`], { encoding: 'utf8' })).toBe('x\n')
  }, RUN_TIMEOUT)

  it('runs the pre-push entry in the tree of the card, and names the signal that ended it', () => {
    const world = newWorld(FACTORY)
    expect(tool(world, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    const ran = `{"cwd":"${world.tree}","entry":"scripts/ci/prepush-entry.ts"}`

    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: false, text: ran })
    put(path.join(world.tree, 'killed'), '')
    expect(tool(world, 'run_check', { card: CARD })).toEqual({ isError: true, text: `${ran}\nthe check was ended by SIGKILL` })
  }, RUN_TIMEOUT)

  it('resumes no client session for a returned card: the card waits for the window', () => {
    const world = newWorld(FACTORY)
    expect(tool(world, 'take_card', { card: CARD })).toEqual({ isError: false, text: expect.any(String) })
    put(path.join(world.tree, 'src/x.ts'), 'export const X = 1\n')

    const answered = tool(world, 'hand_in_evidence', { card: CARD })

    expect(existsSync(world.clientRan)).toBe(false)
    expect(answered).toEqual({ isError: true, text: expect.stringContaining('did not run to its end, so the card waits for the window') })
    expect(eventsAfterTheSeed(world).map(event => event.type)).not.toContain(PR_OPENED)
  }, RUN_TIMEOUT)
})
