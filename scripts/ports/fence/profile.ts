import type { FencePolicy } from './policy.js'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { readableRoots, writableRoots } from './policy.js'

export interface FencePlace {
  home: string
  clientHome: string
  temporary: string
  tools: readonly string[]
  commands?: readonly string[]
  proxyPort: number
}

export interface FenceProfile {
  text: string
  parameters: readonly (readonly [name: string, value: string])[]
}

const DEVICES = ['/dev/null', '/dev/tty', '/dev/dtracehelper'].map(device => `(literal "${device}")`)

export function holds(folder: string, file: string): boolean {
  const within = path.relative(folder, file)
  return within === '' || (within !== '..' && !within.startsWith(`..${path.sep}`) && !path.isAbsolute(within))
}

export function realPlace(file: string): string {
  try {
    return realpathSync.native(file)
  }
  catch {
    const parent = path.dirname(file)
    return parent === file ? file : path.join(realPlace(parent), path.basename(file))
  }
}

function ancestorsWithin(root: string, file: string): string[] {
  const ancestors: string[] = []
  for (let at = path.dirname(file); holds(root, at); at = path.dirname(at)) {
    ancestors.push(at)
    if (at === path.dirname(at))
      break
  }
  return ancestors
}

export function protectedAncestors(protectedPaths: readonly string[], roots: readonly string[]): string[] {
  return [...new Set(protectedPaths.flatMap(file => roots.flatMap(root => ancestorsWithin(root, file))))]
}

class Parameters {
  readonly all: (readonly [string, string])[] = []

  named(name: string, value: string): string {
    this.all.push([name, value])
    return `(param "${name}")`
  }

  each(name: string, values: readonly string[], filter: 'subpath' | 'literal'): string[] {
    return values.map((value, index) => `(${filter} ${this.named(`${name}_${index}`, value)})`)
  }
}

export function renderProfile(policy: FencePolicy, place: FencePlace): FenceProfile {
  const parameters = new Parameters()
  const home = `(subpath ${parameters.named('HOME_DIR', place.home)})`
  const own = [`(subpath ${parameters.named('CLIENT_HOME', place.clientHome)})`, `(subpath ${parameters.named('TMP', place.temporary)})`]
  const readable = [...parameters.each('READ', readableRoots(policy), 'subpath'), ...own, ...parameters.each('TOOL_DIR', place.tools, 'subpath')].join(' ')
  const writable = [...parameters.each('WRITE', writableRoots(policy), 'subpath'), ...own].join(' ')
  const files = policy.protectedPaths.map(entry => entry.path)
  const closed = parameters.each('PROTECTED', files, 'subpath')
  const parents = parameters.each('PROTECTED_PARENT', protectedAncestors(files, [...writableRoots(policy), place.clientHome, place.temporary]), 'literal')
  const sockets = parameters.each('SOCKET', policy.sockets, 'subpath')
  const proxy = parameters.named('PROXY_PORT', String(place.proxyPort))
  const lines = [
    '(version 1)',
    '(allow default)',
    '(deny signal)',
    '(allow signal (target same-sandbox))',
    `(deny file-read-data ${home})`,
    `(allow file-read-data ${readable})`,
    `(deny file-clone ${home})`,
    `(allow file-clone ${readable})`,
    '(deny file-write*)',
    `(allow file-write* ${[writable, ...DEVICES].join(' ')})`,
    '(deny file-link)',
    `(allow file-link ${writable})`,
    ...closed.flatMap(filter => [`(deny file-write* ${filter})`, `(deny file-link ${filter})`]),
    ...parents.map(filter => `(deny file-write* ${filter})`),
    '(deny network*)',
    '(allow network-bind (local ip "localhost:*"))',
    '(allow network-inbound (local ip "localhost:*"))',
    `(allow network-outbound (remote ip (string-append "localhost:" ${proxy})))`,
    ...(policy.localConnections ? ['(allow network-outbound (remote ip "localhost:*"))'] : []),
    ...sockets.map(filter => `(allow network-bind network-outbound ${filter})`),
  ]
  return { text: `${lines.join('\n')}\n`, parameters: parameters.all }
}
