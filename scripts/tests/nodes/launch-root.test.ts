import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { LAUNCH_NODE } from '../../nodes/node-rows.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..', '..', '..')
const ROOT_FILE = 'scripts/nodes/launch/launch-root.ts'
const NODE_FILE = 'scripts/nodes/launch/launch-worker.ts'
const ROOT_NODE = /^export class (\w+) extends Node</m
const NODE_SUBCLASS = /\bclass\s+\w+\s+extends\s+Node\b/
const ROOT_NODE_SHELL = /class LaunchNode extends Node<LaunchStep> \{[\s\S]*?\n\}\n/
const SHELL_METHOD = /^ {2}(?:protected )?(?:override )?(\w+)\([^\n]*\{\n([\s\S]*?)\n {2}\}$/gm
const DELEGATED = /^ {4}return this\.duty\.(\w+)\([^\n]*\)(?: \?\? super\.stepLine\(step\))?$/
const EVENT_QUERY = /\bFROM\s+(?:events|tasks|cards)\b/
const ENTRY_GUARD = /process\.argv\[1\]/
const SPAWN_IMPORT = /from\s+'node:child_process'/
const ROOT_IMPORT = /from\s+'\.\/launch-root\.js'/

function source(file: string): string {
  return readFileSync(path.join(REPOSITORY, file), 'utf8')
}

describe('the composition root of launch holds no node logic', () => {
  it('the node of the root only binds the port: every method hands its call to the duty of the same name', () => {
    const shell = ROOT_NODE_SHELL.exec(source(ROOT_FILE))?.[0] ?? ''
    const methods = [...shell.matchAll(SHELL_METHOD)].map(([, name, body]) => ({ name: name!, body: body! })).filter(method => method.name !== 'constructor')
    expect(methods.length).toBeGreaterThan(0)
    expect(methods.filter(({ name, body }) => DELEGATED.exec(body)?.[1] !== name)).toEqual([])
    expect(methods.map(method => method.name).filter(name => !(name in LaunchDuty.prototype))).toEqual([])
  })

  it('the root queries no bus table of its own: the sessions of a card come from card-record', () => {
    const root = source(ROOT_FILE)
    expect(root.match(new RegExp(EVENT_QUERY, 'g')) ?? []).toHaveLength(0)
    expect(root).toMatch(ENTRY_GUARD)
  })

  it('the node holds the launch duty, no subclass of the bus node, no entry, no spawn and no import of its root', () => {
    const node = source(NODE_FILE)
    expect(node).toContain(`class ${LaunchDuty.name} `)
    expect(node).not.toMatch(NODE_SUBCLASS)
    expect(node).not.toMatch(ENTRY_GUARD)
    expect(node).not.toMatch(SPAWN_IMPORT)
    expect(node).not.toMatch(ROOT_IMPORT)
  })

  it('the factory starts launch from its root', () => {
    expect(FACTORY_WORKERS.launch).toBe(ROOT_FILE)
    expect(ROOT_NODE.exec(source(ROOT_FILE))?.[1]).toBe('LaunchNode')
    expect(source(ROOT_FILE)).toContain('this.declare(LAUNCH_NODE)')
    expect(LAUNCH_NODE.kind).toBe('launch')
  })
})
