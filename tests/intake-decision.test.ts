import type { DecisionsPort } from '../scripts/policy/decisions/decisions.js'
import type { AdmitOptions, AdmitResult } from '../src/commands/intake/admit.js'
import type { IntakeResult } from '../src/commands/intake/index.js'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decisionsOfProjection } from '../scripts/policy/decisions/decisions.js'
import { OWNER_MERGES } from '../scripts/policy/touch-scope.js'
import { ownerPathsOf } from '../src/card/owner-paths.js'
import { riskOf } from '../src/card/risk.js'
import { printAdmit, runAdmit } from '../src/commands/intake/admit.js'
import { NO_OWNER_PATH } from '../src/commands/intake/check.js'
import { INTAKE_EXIT, runIntake } from '../src/commands/intake/index.js'
import { createUi } from '../src/ui/console.js'

import { resolveTheme } from '../src/ui/theme.js'

const NOW = new Date('2026-10-09T09:00:00.000Z')

function heldIn(file: string): DecisionsPort {
  return { inForce: () => decisionsOfProjection(existsSync(file) ? readFileSync(file, 'utf8') : '', NOW).inForce() }
}
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { parking: string, repo: string }

function world(files: readonly string[], ownerMerges = true): World {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-decision-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const file of files) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), '')
  }
  if (ownerMerges) {
    mkdirSync(path.join(repo, 'architecture'), { recursive: true })
    copyFileSync(OWNER_MERGES, path.join(repo, OWNER_MERGES))
  }
  return { parking: path.join(root, 'parking'), repo }
}

function publishingDist(w: World): World {
  writeFileSync(path.join(w.repo, 'package.json'), JSON.stringify({ files: ['dist'] }))
  return w
}

function park(w: World, id: number, decision: string, touches: string): string {
  mkdirSync(w.parking, { recursive: true })
  const file = path.join(w.parking, `${id}.md`)
  writeFileSync(file, `card: #${id} card-${id} [implement/runner/S/cheap/${decision}] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
  return file
}

function admit(w: World, file: string, options: Partial<AdmitOptions> = {}): AdmitResult {
  return runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, ...options }, () => NOW)
}

function cardOf(file: string): string {
  return readFileSync(file, 'utf8').split('\n')[0]!
}

describe('construct intake --admit derives the decision from architecture/owner-merges.md', () => {
  it('an ordinary card with no R1 and no owner path still gets auto', () => {
    const touches = ['src/board/run.ts', 'tests/board/run.test.ts']
    const files = [...touches, '.changeset/config.json']
    const draft = drafted(publishingDist(world(files)), undefined, touches)
    expect(draftedLine(draft)).toContain('/auto]')
    expect(draft.status !== 'refused' && draft.cards[0]!.text).toContain('touches: src/board/run.ts, tests/board/run.test.ts, .changeset/**')
    expect(draft.status !== 'refused' && draft.cards[0]!.text).not.toMatch(/^risk: R1 /m)
    const w = publishingDist(world(files))
    const file = park(w, 80, 'auto', [...touches, '.changeset/**'].join(', '))
    expect(admit(w, file).status).toBe('admitted')
    expect(cardOf(file)).toBe('card: #80 card-80 [implement/runner/S/cheap/auto] · depends — · blocks —')
  })

  it('a card that touches .changeset/config.json gets owner', () => {
    const touches = ['.changeset/config.json']
    expect(riskOf('.changeset/config.json').level).toBe('R1')
    expect(draftedLine(drafted(world(touches), undefined, touches))).toContain('/owner]')
    const w = world(touches)
    const file = park(w, 88, 'auto', touches.join(', '))
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    expect(cardOf(file)).toContain('/owner]')
    expect(readFileSync(file, 'utf8')).toContain('corrected: decision — auto → owner — .changeset/config.json is risk R1')
  })

  it('a touch under .claude/skills makes the card owner', () => {
    const w = world(['.claude/skills/intake/SKILL.md'])
    const file = park(w, 81, 'auto', '.claude/skills/intake/SKILL.md')
    const result = admit(w, file, { autoConfirm: true })
    expect(result.status).toBe('admitted')
    expect(cardOf(file)).toBe('card: #81 card-81 [implement/runner/S/cheap/owner] · depends — · blocks —')
    expect(readFileSync(file, 'utf8')).toContain('corrected: decision — auto → owner — .claude/skills/intake/SKILL.md meets .claude/** of architecture/owner-merges.md')
  })

  it('a prefix touch over an owner glob makes the card owner', () => {
    const w = world(['.claude/skills/intake/SKILL.md'])
    const file = park(w, 82, 'auto', '.claude/**')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    expect(cardOf(file)).toContain('/owner]')
  })

  it('an R1 card gets owner and stays owner after intake --admit', () => {
    const touches = ['eslint.config.mjs', 'tests/dependency-policy.test.ts']
    expect(riskOf('eslint.config.mjs').level).toBe('R1')
    const w = world(touches)
    const kept = park(w, 83, 'owner', touches.join(', '))
    expect(admit(w, kept).status).toBe('admitted')
    expect(cardOf(kept)).toBe('card: #83 card-83 [implement/runner/S/cheap/owner] · depends — · blocks —')
    expect(readFileSync(kept, 'utf8')).not.toContain('corrected: decision')
    const raised = park(w, 84, 'auto', touches.join(', '))
    expect(admit(w, raised, { autoConfirm: true }).status).toBe('admitted')
    expect(cardOf(raised)).toContain('/owner]')
    expect(readFileSync(raised, 'utf8')).toContain('corrected: decision — auto → owner — eslint.config.mjs is risk R1')
    for (const decision of ['owner', 'auto', undefined])
      expect(draftedLine(drafted(world(touches), decision, touches))).toContain('/owner]')
  })

  it('an owner decision with no owner path and no R1 touch stays owner and is never refused', () => {
    const w = world(['src/board/run.ts'])
    const file = park(w, 87, 'owner', 'src/board/**')
    const result = admit(w, file)
    expect(result.status).toBe('admitted')
    expect(cardOf(file)).toContain('/owner]')
    expect(readFileSync(file, 'utf8')).not.toContain(NO_OWNER_PATH)
    const lines: string[] = []
    expect(printAdmit(createUi(resolveTheme({ plain: true }), line => lines.push(line)), result)).not.toBe(INTAKE_EXIT.refused)
  })

  it('an R1 card on the approval rules is owner by its owner-merges row', () => {
    const w = world(['scripts/ladder/approve.ts'])
    expect(riskOf('scripts/ladder/approve.ts').level).toBe('R1')
    const file = park(w, 85, 'auto', 'scripts/ladder/approve.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    expect(cardOf(file)).toContain('/owner]')
    expect(readFileSync(file, 'utf8')).toContain('scripts/ladder/approve.ts meets scripts/ladder/approve.ts of architecture/owner-merges.md, owner by risk R1')
  })

  it('every approval-rules path is R1', () => {
    const { byRisk } = ownerPathsOf(readFileSync(OWNER_MERGES, 'utf8'))
    const globs = byRisk.filter(row => row.level === 'R1').flatMap(row => row.globs)
    expect(globs).toContain('scripts/ladder/approve.ts')
    expect(globs.filter(glob => riskOf(glob).level !== 'R1')).toEqual([])
  })

  it('an approval-rules path is no merge kind, so a pull request on it is not owner-merged by its path', () => {
    const { globs } = ownerPathsOf(readFileSync(OWNER_MERGES, 'utf8'))
    expect(globs.filter(glob => glob.startsWith('scripts/ladder/'))).toEqual([])
  })

  it('in a repository with no owner-merges.md the card\'s decision stands', () => {
    const w = world(['src/board/run.ts'], false)
    const file = park(w, 86, 'owner', 'src/board/**')
    expect(admit(w, file).status).toBe('admitted')
    expect(cardOf(file)).toContain('/owner]')
  })
})

describe('a refused witness downgrade hands the owner the decision admit accepts', () => {
  const FIRST = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0; red on main'
  const SECOND = '`pnpm exec vitest run scripts/tests/b.test.ts -t \'the change\'` exits 0; red on main'
  const KEPT = '`pnpm exec vitest run scripts/tests/c.test.ts -t \'the change\'` exits 0'
  const WITH_WITNESS_FILES = ['src/board/run.ts', 'scripts/tests/a.test.ts', 'scripts/tests/b.test.ts', 'scripts/tests/c.test.ts']

  function body(...witnesses: string[]): string {
    return `Do the thing.\n\nWitnesses:\n${witnesses.map(witness => `- ${witness}`).join('\n')}`
  }

  function amended(w: World, decisions: string): AdmitResult {
    const file = park(w, 90, 'auto', 'src/board/**')
    const line = cardOf(file).slice('card: '.length)
    writeFileSync(file, `${readFileSync(file, 'utf8').replace('Do the thing.\n', '')}${body(KEPT)}\n`)
    const previous = readFileSync(file, 'utf8').replace(body(KEPT), body(FIRST, SECOND, KEPT))
    return admit(w, file, { decisions: heldIn(decisions), admissions: () => ({ card: line, bodySha: null, ts: null, confirmation: null, source: 'admit', text: previous }) })
  }

  function decided(w: World, words: string, cards = '#90'): string {
    const file = path.join(path.dirname(w.repo), 'owner-decisions.md')
    writeFileSync(file, `# Owner decisions\n\n- D-7 · 2026-10-13 — ${words} · card ${cards} · decisions:add\n`)
    return file
  }

  it('a refused witness downgrade prints the owner answer command with the exact phrase admit accepts', () => {
    const w = world(WITH_WITNESS_FILES)
    const held = amended(w, path.join(path.dirname(w.repo), 'owner-decisions.md'))
    const command = 'construct-answer decide #90 "разрешить понижение свидетелей #90 W1 W2"'
    expect(held).toMatchObject({ status: 'ownerWait', downgrades: [FIRST, SECOND], command })
    const lines: string[] = []
    expect(printAdmit(createUi(resolveTheme({ plain: true }), line => lines.push(line)), held)).toBe(INTAKE_EXIT.waiting)
    expect(lines.join('\n')).toContain(command)
    expect(amended(w, decided(w, /"(.+)"$/.exec(command)![1]!))).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a decision naming the card and the witnesses in any order with the word понижение allows the downgrade', () => {
    for (const words of ['[owner] W2 и W1 у #90: понижение разрешаю', '[owner] #90 — понижение W1, W2', '[owner] Понижение W2 W1 карты #90 разрешено']) {
      const w = world(WITH_WITNESS_FILES)
      expect(amended(w, decided(w, words)), words).toMatchObject({ status: 'admitted', source: 'amend' })
    }
    for (const [words, cards] of [['[owner] #90 W1 W2 разрешаю'], ['[owner] понижение W1 W2'], ['[owner] понижение #901 W1 W2'], ['[owner] понижение #90 W1 W21'], ['[owner] понижение #90 W1 W2', '#91']]) {
      const w = world(WITH_WITNESS_FILES)
      expect(amended(w, decided(w, words!, cards)), words).toMatchObject({ status: 'ownerWait' })
    }
  })
})

function drafted(w: World, decision: string | undefined, touches: readonly string[]): IntakeResult {
  const draft = path.join(path.dirname(w.repo), 'draft.json')
  writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'drafted-card', kind: 'implement', milestone: 'black-ice', size: 'S', contour: 'cheap', decision, who: 'shift', touches, task: 'Do the thing.', witnesses: ['`pnpm test` passes'] }] }))
  return runIntake({ draft, taken: '-', parking: w.parking, dir: w.repo, dryRun: true, autoConfirm: false, readStdin: () => '600' })
}

function draftedLine(result: IntakeResult): string {
  if (result.status === 'refused')
    throw new Error(`refused: ${result.detail.join('; ')}`)
  return result.cards[0]!.text.split('\n')[0]!
}

describe('construct intake --draft derives the decision from architecture/owner-merges.md', () => {
  it('a drafted card gets its decision from owner-merges at --draft', () => {
    const toOwner = world(['.claude/skills/intake/SKILL.md'])
    expect(draftedLine(drafted(toOwner, 'auto', ['.claude/skills/intake/SKILL.md']))).toContain('/owner]')
    const keptOwner = world(['src/board/run.ts'])
    expect(draftedLine(drafted(keptOwner, 'owner', ['src/board/run.ts']))).toContain('/owner]')
    const withoutOwnerMerges = world(['src/board/run.ts'], false)
    expect(draftedLine(drafted(withoutOwnerMerges, 'owner', ['src/board/run.ts']))).toContain('/owner]')
  })

  it('a drafted card with no decision gets auto when no owner path is met, and owner when one is', () => {
    const toAuto = drafted(world(['src/board/run.ts']), undefined, ['src/board/run.ts'])
    expect(draftedLine(toAuto)).toContain('/auto]')
    expect(toAuto.status !== 'refused' && toAuto.cards[0]!.text).not.toContain('unclear: decision')
    expect(draftedLine(drafted(world(['.claude/skills/intake/SKILL.md']), undefined, ['.claude/skills/intake/SKILL.md']))).toContain('/owner]')
  })
})
