import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as discovery from '../../../../src/model/discovery.js'
import * as layout from '../../../core/factory-paths.js'
import * as session from '../../../supervisor/heartbeat.js'
import * as windowBeats from '../../../window/window-heartbeat.js'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const IMPORT_SOURCE = /^(?:import|export)\s[^']*from\s+'([^']+)'/gm

const ENGRAM_READERS = ['src/commands/attach/settings.ts', 'src/commands/detach/preview.ts', 'src/commands/detach/beside.ts', 'src/model/discovery.ts'] as const

function importsOf(file: string): string[] {
  const source = readFileSync(path.join(REPO, file), 'utf8')
  return [...source.matchAll(IMPORT_SOURCE)].map(match => path.posix.join(path.posix.dirname(file), match[1]!))
}

function importLinesOf(file: string): string[] {
  return readFileSync(path.join(REPO, file), 'utf8').split('\n').filter(line => /^(?:import|export)\s.*\sfrom\s+'/.test(line))
}

describe('the three upward edges Q874 names are gone from the import graph', () => {
  it('prepush imports no machine lock: the gate receives its queue', () => {
    expect(importsOf('scripts/ci/prepush.ts')).not.toContain('scripts/quality/lock.js')
  })

  it('the restart role imports nothing under scripts/window and reads windowLive from the session module', () => {
    const imports = importsOf('scripts/nodes/restart/role.ts')
    expect(imports.filter(target => target.startsWith('scripts/window/'))).toEqual([])
    expect(imports).toContain('scripts/supervisor/heartbeat.js')
    expect(session.windowLive).toBeTypeOf('function')
    expect('windowLive' in windowBeats).toBe(false)
  })

  it('attach, detach and discovery take engramFile from the layout owner, not from discovery', () => {
    for (const file of ENGRAM_READERS) {
      const engramLines = importLinesOf(file).filter(line => /\bengramFile\b|\bEngramPlace\b/.test(line))
      expect(engramLines.length, file).toBeGreaterThan(0)
      expect(engramLines.every(line => line.includes('scripts/core/factory-paths.js')), file).toBe(true)
    }
    expect('engramFile' in discovery).toBe(false)
    expect(layout.engramFile('/repo', { attached: false, home: '/home' })).toBe(path.join('/repo', 'construct.model.json'))
  })
})
