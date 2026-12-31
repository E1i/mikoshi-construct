import type { BubblewrapMachine } from './bubblewrap.js'
import type { FencePolicy } from './policy.js'
import type { FencePlace, FenceProfile } from './profile.js'
import path from 'node:path'
import { systemNamed } from '../process/index.js'
import { ASKS_NODE_ITS_VERSION, BUBBLEWRAP, bubblewrapArguments, bubblewrapOn, foldersTheClientMayChange, makeMountPoints, whyBubblewrapCannotStart } from './bubblewrap.js'
import { renderProfile } from './profile.js'

export type FenceMachine = BubblewrapMachine

export interface FenceStart {
  program: string
  around: (command: string, args: readonly string[]) => string[]
  release: () => void
}

export interface FenceBackend {
  program: string
  localhost: string
  rehearsed: readonly [command: string, ...args: string[]]
  proxySocketIn: (temporary: string) => string | undefined
  startFor: (policy: FencePolicy, place: FencePlace, machine: FenceMachine) => FenceStart
  whyForbidden: (machine: FenceMachine, changeable: readonly string[]) => string | null
}

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

const PROXY_SOCKET = 'proxy.sock'

function proxySocketIn(temporary: string): string {
  return path.join(temporary, PROXY_SOCKET)
}

function sandboxArguments(profile: FenceProfile, command: string, args: readonly string[]): string[] {
  return [...profile.parameters.flatMap(([name, value]) => ['-D', `${name}=${value}`]), '-p', profile.text, command, ...args]
}

const BACKENDS: readonly FenceBackend[] = [
  {
    program: SANDBOX_EXEC,
    localhost: 'leaves localhost open; every service on this machine is reachable',
    rehearsed: ['/usr/bin/true'],
    proxySocketIn: () => undefined,
    startFor: (policy, place) => {
      const profile = renderProfile(policy, place)
      return { program: SANDBOX_EXEC, around: (command, args) => sandboxArguments(profile, command, args), release: () => {} }
    },
    whyForbidden: () => null,
  },
  {
    program: BUBBLEWRAP,
    localhost: 'gives the session a localhost of its own; no service on the localhost of this machine is reached',
    rehearsed: ASKS_NODE_ITS_VERSION,
    proxySocketIn,
    startFor: (policy, place, { searchPath }) => {
      const program = bubblewrapOn(searchPath, foldersTheClientMayChange(policy, place))
      const release = makeMountPoints(policy, place)
      try {
        return { program, around: bubblewrapArguments(policy, place, proxySocketIn(place.temporary)), release }
      }
      catch (error) {
        release()
        throw error
      }
    },
    whyForbidden: whyBubblewrapCannotStart,
  },
]

export function fenceBackendOf(platform: string): FenceBackend | null {
  const program = systemNamed(platform).sandboxProgram
  return BACKENDS.find(backend => backend.program === program) ?? null
}
