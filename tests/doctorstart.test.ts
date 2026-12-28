import type { FactoryChecklist, FactoryItemName } from '../src/commands/doctor/index.js'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { WINDOW_HEARTBEAT } from '../scripts/core/events/events.js'
import { Rejection } from '../scripts/core/events/stored-event.js'
import { OWNER_AGENT_FILE } from '../scripts/core/layout/bus-path.js'
import { HANDOFF_DIR_VARIABLE } from '../scripts/core/layout/handoff-dir.js'
import { statusOf } from '../scripts/core/session/handoff-status.js'
import { BOARD_PAGE_BUS } from '../scripts/tests/bus/board-on-fake.js'
import { openingItsDirectory } from '../scripts/tests/bus/bus-fake-dirs.js'
import { busOnFakeStore } from '../scripts/tests/bus/bus-fake.js'
import { sessionHandoffOf } from '../scripts/window/handoff-write.js'
import { HANDOFF_VARIABLE, OWNER_COMMANDS, PACKAGE_COMMANDS } from '../scripts/window/loop.js'
import { browserLabExcludedCommand, PROCESS_TABLE_COMMAND } from '../src/commands/attach/settings.js'
import { SYNC_APPLY } from '../src/commands/doctor/factory.js'
import { DOCTOR_EXIT, factoryChecklist, printFactoryChecklist } from '../src/commands/doctor/index.js'
import { runInit } from '../src/commands/init.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'

const { appendEvent, openBus } = openingItsDirectory(busOnFakeStore(DatabaseSync, Rejection))
const LIVENESS_BUS = BOARD_PAGE_BUS.board.readOnly

const NOW = new Date('2026-11-02T12:00:00.000Z')
const EDIT_LOCAL_SETTINGS = '$EDITOR .claude/settings.local.json'

interface Factory {
  dir: string
  bus: string
  home: string
  handoffs: string
}

function scratch(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix))
}

async function readyFactory(): Promise<Factory> {
  const dir = scratch('construct-doctorstart-')
  mkdirSync(path.join(dir, '.git'))
  const home = scratch('construct-doctorstart-home-')
  await runInit(createUi(resolveTheme({ plain: true }), silentWriter), { dir, preset: 'node-backend', ai: 'claude', yes: true, dryRun: false, env: {}, home })
  const factory = { dir, home, bus: path.join(scratch('construct-doctorstart-bus-'), 'bus.db'), handoffs: scratch('construct-doctorstart-handoff-') }
  const ts = new Date(NOW.getTime() - 60_000).toISOString()
  const db = openBus(factory.bus)
  try {
    appendEvent(db, { ts, type: WINDOW_HEARTBEAT, actor: 'worker:window:tab-1', cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:tab-1:${ts}`, payload: { session: 'tab-1', mode: 'tab' }, legacy: false })
  }
  finally {
    db.close()
  }
  const decisions = ['merge', 'update'].map((queue, index) => `- D-${index + 1} · 2026-11-02 — [owner] allow-live ${queue} · until 2026-11-02T18:00Z · decisions:add`)
  writeFileSync(path.join(path.dirname(factory.bus), 'owner-decisions.md'), `# Owner decisions\n\n${decisions.join('\n')}\n`)
  handoff(factory, 'STATUS: CONTINUE')
  return factory
}

function handoff(factory: Factory, ...lines: string[]): string {
  const file = path.join(factory.handoffs, 'miko.md')
  writeFileSync(file, `# Handoff\n\n${lines.join('\n')}\n`)
  return file
}

function localSettings(factory: Factory, settings: string): void {
  writeFileSync(path.join(factory.dir, '.claude/settings.local.json'), settings)
}

function check(factory: Factory): FactoryChecklist {
  return factoryChecklist(factory.dir, LIVENESS_BUS, { env: { CONSTRUCT_BUS_DB: factory.bus, [HANDOFF_DIR_VARIABLE]: factory.handoffs }, home: factory.home, now: NOW })
}

function red(checklist: FactoryChecklist): Partial<Record<FactoryItemName, string | null>> {
  return Object.fromEntries(checklist.items.filter(item => !item.goes).map(item => [item.item, item.command]))
}

function printed(checklist: FactoryChecklist): { text: string, exit: number } {
  const lines: string[] = []
  const exit = printFactoryChecklist(createUi(resolveTheme({ plain: true }), (text: string) => {
    lines.push(text)
  }), checklist)
  return { text: lines.join(''), exit }
}

function writeContinue(file: string): string {
  return `miko handoff write ${file} <draft ending STATUS: CONTINUE>`
}

describe('doctor --factory checks that the factory can start without the owner', () => {
  it('doctor --factory is red when the window handoff is not CONTINUE', async () => {
    const factory = await readyFactory()
    expect(red(check(factory))).toEqual({})
    for (const status of ['OWNER', 'DONE', 'STOP']) {
      const file = handoff(factory, 'STATUS: CONTINUE', `STATUS: ${status}`)
      const checklist = check(factory)
      expect(red(checklist), status).toEqual({ 'window-continue': writeContinue(file) })
      const { text, exit } = printed(checklist)
      expect(exit).toBe(DOCTOR_EXIT.notOk)
      expect(text).toContain(PLAIN_LORE.factoryItem['window-continue'])
      expect(text).toContain(PLAIN_LORE.factoryRun(writeContinue(file)))
    }
    expect(red(check({ ...factory, handoffs: scratch('construct-doctorstart-no-handoff-') }))).toEqual({ 'window-continue': expect.stringContaining('<draft ending STATUS: CONTINUE>') })
    handoff(factory, 'STATUS: OWNER', 'STATUS: CONTINUE — the owner answered')
    expect(red(check(factory))).toEqual({})
  })

  it('doctor --factory is red when settings.local.json widens card-session permissions', async () => {
    const factory = await readyFactory()
    localSettings(factory, JSON.stringify({ enabledPlugins: {}, permissions: { allow: [], deny: ['Bash(rm:*)'] } }))
    expect(red(check(factory))).toEqual({})
    localSettings(factory, JSON.stringify({ sandbox: { excludedCommands: [browserLabExcludedCommand(factory.home)] } }))
    expect(red(check(factory))).toEqual({})
    const widening = [
      { sandbox: { excludedCommands: [browserLabExcludedCommand(factory.home), 'git'] } },
      { sandbox: { excludedCommands: [browserLabExcludedCommand(factory.home)], enabled: false } },
      { permissions: { allow: ['Bash(gh pr merge:*)'] } },
      { permissions: { additionalDirectories: ['/elsewhere'] } },
      { permissions: { defaultMode: 'bypassPermissions' } },
      { sandbox: { excludedCommands: ['git'] } },
    ]
    for (const settings of widening) {
      localSettings(factory, JSON.stringify(settings))
      const checklist = check(factory)
      const turnsTheSandboxOff = JSON.stringify(settings).includes('"enabled":false')
      expect(red(checklist), JSON.stringify(settings)).toEqual({ 'card-permissions': EDIT_LOCAL_SETTINGS, ...(turnsTheSandboxOff ? { 'role-environment': SYNC_APPLY } : {}) })
      const { text, exit } = printed(checklist)
      expect(exit).toBe(DOCTOR_EXIT.notOk)
      expect(text).toContain(PLAIN_LORE.factoryItem['card-permissions'])
    }
    for (const unreadable of ['{ not json', 'null', '[]', '"allow"', '{"permissions":["Bash(gh pr merge:*)"]}']) {
      localSettings(factory, unreadable)
      expect(red(check(factory)), unreadable).toEqual({ 'card-permissions': EDIT_LOCAL_SETTINGS })
    }
  })

  it('doctor --factory reads the exact process-table ps line as allowed and any other ps form as widening', async () => {
    const factory = await readyFactory()
    const lab = browserLabExcludedCommand(factory.home)
    expect(PROCESS_TABLE_COMMAND).toBe('ps -Ao pid=,ppid=,pgid=,lstart=,args=')
    for (const allowed of [[PROCESS_TABLE_COMMAND], [lab, PROCESS_TABLE_COMMAND]]) {
      localSettings(factory, JSON.stringify({ sandbox: { excludedCommands: allowed } }))
      expect(red(check(factory)), JSON.stringify(allowed)).toEqual({})
    }
    for (const form of ['ps *', 'ps', 'ps -Ao *', `${PROCESS_TABLE_COMMAND} *`, `${PROCESS_TABLE_COMMAND} `, 'ps -A']) {
      localSettings(factory, JSON.stringify({ sandbox: { excludedCommands: [lab, PROCESS_TABLE_COMMAND, form] } }))
      expect(red(check(factory)), form).toEqual({ 'card-permissions': EDIT_LOCAL_SETTINGS })
    }
  })

  it('doctor --factory reads the handoff the window writes and judges its STATUS: as the window loop does', async () => {
    const factory = await readyFactory()
    const named = path.join(scratch('construct-doctorstart-named-'), 'named.md')
    const situations: NodeJS.ProcessEnv[] = [{}, { [HANDOFF_DIR_VARIABLE]: factory.handoffs }, { [HANDOFF_DIR_VARIABLE]: factory.handoffs, [HANDOFF_VARIABLE]: named }]
    for (const env of situations) {
      const file = sessionHandoffOf(env, factory.home, factory.dir)!
      mkdirSync(path.dirname(file), { recursive: true })
      const at = (text: string): FactoryChecklist => {
        writeFileSync(file, text)
        return factoryChecklist(factory.dir, LIVENESS_BUS, { env: { CONSTRUCT_BUS_DB: factory.bus, ...env }, home: factory.home, now: NOW })
      }
      for (const text of ['STATUS: CONTINUE\n', 'STATUS: OWNER\nSTATUS: CONTINUE\n', 'STATUS: CONTINUE\nSTATUS: OWNER\n', 'STATUS: CONTINUE\nSTATUS: LATER\n', ' STATUS: CONTINUE\n', 'STATUS:CONTINUE\n', 'STATUS: CONTINUED\n', 'no status\n'])
        expect(red(at(text))['window-continue'] === undefined, JSON.stringify({ env, text })).toBe(statusOf(text) === 'CONTINUE')
      expect(red(at('STATUS: OWNER\n'))['window-continue']).toBe(`${PACKAGE_COMMANDS.write} ${file} <draft ending STATUS: CONTINUE>`)
    }
    mkdirSync(path.dirname(path.join(factory.dir, OWNER_AGENT_FILE)), { recursive: true })
    writeFileSync(path.join(factory.dir, OWNER_AGENT_FILE), '')
    const owned = sessionHandoffOf({}, factory.home, factory.dir)!
    mkdirSync(path.dirname(owned), { recursive: true })
    writeFileSync(owned, 'STATUS: OWNER\n')
    expect(red(factoryChecklist(factory.dir, LIVENESS_BUS, { env: { CONSTRUCT_BUS_DB: factory.bus }, home: factory.home, now: NOW }))['window-continue']).toBe(`${OWNER_COMMANDS.write} ${owned} <draft ending STATUS: CONTINUE>`)
  })

  it('every new item names in both lores what would make it go', () => {
    for (const lore of [LORE, PLAIN_LORE]) {
      expect(lore.factoryItem['card-permissions']).toContain('~/.claude/settings.json')
      expect(lore.factoryItem['window-continue']).toContain('STATUS: CONTINUE')
    }
  })
})
