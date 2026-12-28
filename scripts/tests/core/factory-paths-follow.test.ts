import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const MOVED = 'scripts/moved'
const SCRIPTS = path.resolve(import.meta.dirname, '../..')
const REVIEW_MARKERS_OF_THE_REGISTRY = /export const REVIEW_WORKER_MARKERS = \[`\$\{FACTORY_WORKERS\.review\} \$\{SWITCH_FLAG\}`, /
const REVIEW_LAUNCH_UNDER_THE_MARKERS = /export function reviewLaunch\([^\n]*\n {2}return \{[^\n]*\bmarkers: REVIEW_WORKER_MARKERS,/
const HEADER_OF_THE_REGISTRY = /export const HEADER_FILE = path\.join\(import\.meta\.dirname, '\.\.', '\.\.', '\.\.', FACTORY_RUNTIME\.shiftHeader\)/
const SWITCH_FLAG = '--on'

function sourceOf(file: string): string {
  return readFileSync(path.join(SCRIPTS, file), 'utf8')
}

afterEach(() => {
  vi.doUnmock('../../core/layout/factory-paths.js')
  vi.resetModules()
})

describe('a path moved in the factory registry', () => {
  it('the spawners and markers follow a path moved in the registry', async () => {
    vi.resetModules()
    vi.doMock('../../core/layout/factory-paths.js', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../core/layout/factory-paths.js')>()
      const moved = <T extends Record<string, string>>(paths: T) => Object.fromEntries(Object.entries(paths).map(([id, file]) => [id, file.replace('scripts/', `${MOVED}/`)])) as T
      return { ...real, FACTORY_RUNTIME: moved(real.FACTORY_RUNTIME), FACTORY_WORKERS: moved(real.FACTORY_WORKERS), FACTORY_NAMED: moved(real.FACTORY_NAMED) }
    })
    const { BUS_RUN_MARKERS } = await import('../../supervisor/bg.js')
    const { FACTORY_RUNTIME, FACTORY_WORKERS } = await import('../../core/layout/factory-paths.js')
    const { fakeReviewLaunch } = await import('../bus/bus-fake.js')
    const composition = sourceOf('supervisor/composition.ts')
    expect(composition).toMatch(REVIEW_MARKERS_OF_THE_REGISTRY)
    expect(composition).toMatch(REVIEW_LAUNCH_UNDER_THE_MARKERS)
    const review = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
    const { SUPERVISOR_LAUNCH } = await import('../../supervisor/worker-keeper.js')
    const { workerLaunches } = await import('../../supervisor/workers.js')
    const { USAGE } = await import('../../window/window.js')
    const { TREE_PR_ENTRY, treePrCommand } = await import('../../ports/tree-publish.js')
    const { LOOP_SCRIPT } = await import('../../window/exit.js')
    const markers = [BUS_RUN_MARKERS, review.markers, SUPERVISOR_LAUNCH.markers, ...Object.values(workerLaunches(review)).map(launch => launch.markers)]
    expect(markers.map(list => list[0]!.startsWith(`${MOVED}/`))).toEqual(markers.map(() => true))
    expect(USAGE).toContain(`${MOVED}/window/window-root.ts`)
    expect(treePrCommand('/repo')).toContain(`${MOVED}/nodes/launch/tree-pr-cli.ts`)
    expect(LOOP_SCRIPT).toBe(`${MOVED}/window/loop-root.ts`)
    expect(sourceOf('nodes/launch/launch-root.ts')).toMatch(HEADER_OF_THE_REGISTRY)
    const headerFile = path.join(SCRIPTS, '..', FACTORY_RUNTIME.shiftHeader)
    const { BRIEF_FINISH_CLI } = await import('../../ladder/ladder-starter.js')
    const { OWNER_AGENT, OWNER_AGENT_FILE } = await import('../../core/layout/bus-path.js')
    expect(TREE_PR_ENTRY).toBe(`${MOVED}/nodes/launch/tree-pr-cli`)
    expect(headerFile.endsWith(`${MOVED}/nodes/launch/header.md`)).toBe(true)
    expect(BRIEF_FINISH_CLI).toBe(`${MOVED}/ladder/brief-finish-entry.ts`)
    expect(OWNER_AGENT_FILE).toBe(`${MOVED}/supervisor/launchd/${OWNER_AGENT}.plist`)
  })
})
