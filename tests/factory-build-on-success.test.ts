import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'tsup'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkoutOnlyGraph, factoryAssets, factoryBuild, factoryGraph, OUT_DIR, packIgnores } from '../tsup.config.js'

const BUILD_TIMEOUT_MS = 300_000
const PACK_IGNORE = '.npmignore'

let root: string
let outDir: string

function missingTwinsOf(sources: readonly string[]): string[] {
  return sources.filter(source => !existsSync(path.join(outDir, source.replace(/\.ts$/, '.js'))))
}

describe('the factory build with its own onSuccess', () => {
  beforeAll(async () => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'factory-on-success-')))
    outDir = path.join(root, OUT_DIR)
    await build({ ...factoryBuild, outDir, config: false, silent: true })
  }, BUILD_TIMEOUT_MS)

  afterAll(() => {
    if (root !== undefined)
      rmSync(root, { recursive: true, force: true })
  })

  it('writes every checkout-only twin into the directory it builds into, beside the factory twins', () => {
    const checkoutOnly = checkoutOnlyGraph()
    expect(checkoutOnly.length).toBeGreaterThan(0)
    expect(missingTwinsOf(checkoutOnly)).toEqual([])
    expect(missingTwinsOf(factoryGraph())).toEqual([])
  })

  it('writes the pack ignore that names the checkout-only twins into each top folder', () => {
    const ignores = Object.entries(packIgnores(checkoutOnlyGraph()))
    expect(ignores.length).toBeGreaterThan(0)
    for (const [top, lines] of ignores)
      expect(readFileSync(path.join(outDir, top, PACK_IGNORE), 'utf8').trimEnd().split('\n')).toEqual(lines)
  })

  it('copies every factory asset into the directory it builds into', () => {
    expect(factoryAssets().filter(asset => !existsSync(path.join(outDir, asset)))).toEqual([])
  })

  it('keeps dist as the directory pnpm build writes', () => {
    expect(factoryBuild.outDir).toBe('dist')
  })
})
