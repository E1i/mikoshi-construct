import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runIntake } from '../../../src/commands/intake/index.js'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'

const TAKEN = 'taken.txt'
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function repositoryWith(milestones: string[] | undefined): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'draft-milestone-'))
  dirs.push(dir)
  writeFileSync(path.join(dir, 'a.ts'), '')
  writeFileSync(path.join(dir, TAKEN), '')
  if (milestones !== undefined)
    writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, milestones }))
  return dir
}

function intake(dir: string, milestone: string, dryRun = false): ReturnType<typeof runIntake> {
  const parking = path.join(dir, 'parking')
  mkdirSync(parking, { recursive: true })
  const draft = JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'listed-milestone', kind: 'implement', milestone, size: 'S', decision: 'auto', who: 'shift', touches: ['a.ts'], task: 'Do it.', witnesses: ['`test -f a.ts` passes'] }] })
  return runIntake({ draft: '-', taken: path.join(dir, TAKEN), parking, parkingRoot: parking, contourMap: path.join(dir, 'no-contour-map.md'), dir, dryRun, autoConfirm: true, readStdin: () => draft })
}

function parkedIn(dir: string): string[] {
  const parking = path.join(dir, 'parking')
  return existsSync(parking) ? readdirSync(parking) : []
}

describe('intake draft milestones', () => {
  it('refuses a milestone outside the repository milestone list and parks nothing', () => {
    const dir = repositoryWith(['construct', 'factory-0.47.0'])
    const result = intake(dir, 'harness')
    expect(result).toEqual({ status: 'refused', refusal: 'invalid', detail: [`milestone 'harness' is not one of construct, factory-0.47.0`] })
    expect(parkedIn(dir)).toEqual([])
  })

  it('refuses it on a dry run too', () => {
    const dir = repositoryWith(['construct'])
    expect(intake(dir, 'harness', true).status).toBe('refused')
  })

  it('parks a card whose milestone is listed', () => {
    const dir = repositoryWith(['construct'])
    expect(intake(dir, 'construct').status).toBe('written')
    expect(parkedIn(dir)).toHaveLength(1)
  })

  it('parks any slug milestone when the repository lists none', () => {
    const dir = repositoryWith(undefined)
    expect(intake(dir, 'harness').status).toBe('written')
  })
})
