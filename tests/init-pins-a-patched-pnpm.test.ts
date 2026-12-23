import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { runInit } from '../src/commands/init.js'
import { createUi, silentWriter } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'

const machinePnpm = vi.hoisted(() => ({ version: null as string | null }))

vi.mock('../src/detect/package-manager.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/detect/package-manager.js')>()
  return { ...actual, detectPnpmVersion: () => machinePnpm.version }
})

async function packageManagerInitWrites(onThePath: string): Promise<string | undefined> {
  machinePnpm.version = onThePath
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-patched-pnpm-'))
  await runInit(createUi(resolveTheme({ plain: true }), silentWriter), { dir, preset: 'node-library', name: 'patched', yes: true, dryRun: false })
  return (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { packageManager?: string }).packageManager
}

describe('init writes no pnpm with a known critical advisory', () => {
  it('init with pnpm 12.4.2 or 12.9.1 on the path pins 12.10.1, and with 12.10.0 keeps 12.10.0', async () => {
    expect(await packageManagerInitWrites('12.4.2')).toBe('pnpm@12.10.1')
    expect(await packageManagerInitWrites('12.9.1')).toBe('pnpm@12.10.1')
    expect(await packageManagerInitWrites('12.10.0')).toBe('pnpm@12.10.0')
  })
})
