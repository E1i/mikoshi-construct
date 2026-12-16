import { describe, expect, it } from 'vitest'
import { geometryWitnessOf, NO_VISUAL_ADAPTER, visualLineOf, visualOnly, visualPaths, withVisualLine } from '../../src/card/visual-only.js'
import { declaredVisual } from '../../src/commands/attach/record.js'
import { upgradeManifest } from '../../src/manifest.js'

const ADAPTER = { name: 'sample', styles: ['look/**'], markup: ['pages/**/*.tpl'], logic: ['\\{\\{', '\\bif=', '\\bon[a-z]+='] }
const STYLE = { path: 'look/forms/field.css', lines: ['color: red;', 'color: blue;'] }
const PLAIN_MARKUP = { path: 'pages/home/index.tpl', lines: ['<p class="lead">', '<p class="lead wide">'] }
const GEOMETRY = 'W7: `node scripts/construct/geometry-witness.mjs --base a --head b --page /` · head pass · base fail · acceptance'

describe('visual-only by the adapter a repository declares', () => {
  it('styles and markup with no logic are visual-only', () => {
    expect(visualOnly(ADAPTER, [STYLE, PLAIN_MARKUP])).toEqual({ kind: 'visual', paths: [STYLE.path, PLAIN_MARKUP.path] })
  })

  it('markup with an expression, a condition or a handler is not visual-only', () => {
    const logic = { '<p>{{ total }}</p>': '\\{\\{', '<p if="paid">': '\\bif=', '<p onclick="pay()">': '\\bon[a-z]+=' }
    for (const [line, pattern] of Object.entries(logic))
      expect(visualOnly(ADAPTER, [STYLE, { path: PLAIN_MARKUP.path, lines: ['<p>', line] }]), line).toEqual({ kind: 'ordinary', why: `a changed line of ${PLAIN_MARKUP.path} holds ${pattern}, which the sample adapter marks as logic` })
  })

  it('a logic pattern is read in markup alone, so a style line that looks like one stays visual', () => {
    expect(visualOnly(ADAPTER, [{ path: STYLE.path, lines: ['/* {{ */'] }]).kind).toBe('visual')
  })

  it('a repository with no adapter has no visual-only change', () => {
    expect(visualOnly(null, [STYLE])).toEqual({ kind: 'ordinary', why: NO_VISUAL_ADAPTER })
    expect(declaredVisual(() => null)).toBeNull()
    expect(declaredVisual(() => '{}')).toBeNull()
  })

  it('a path outside the adapter is not visual-only and is named', () => {
    expect(visualOnly(ADAPTER, [STYLE, { path: 'server/pay.ts', lines: [] }])).toEqual({ kind: 'ordinary', why: 'server/pay.ts is outside the paths of the sample adapter' })
  })

  it('changed lines that could not be read are not visual-only', () => {
    expect(visualOnly(ADAPTER, [{ path: STYLE.path, lines: null }])).toEqual({ kind: 'ordinary', why: `the changed lines of ${STYLE.path} could not be read` })
  })

  it('tests, the changeset and generated twins stand aside, and alone they make nothing visual', () => {
    const aside = ['tests/look.test.ts', '.changeset/look.md', '.changeset/**', 'contract/surface.json']
    expect(visualPaths(ADAPTER, [STYLE.path, ...aside])).toEqual({ kind: 'visual', paths: [STYLE.path] })
    expect(visualPaths(ADAPTER, aside)).toEqual({ kind: 'ordinary', why: 'nothing changes a path of the sample adapter' })
    expect(visualPaths(ADAPTER, [STYLE.path, '.changeset/config.json']).kind).toBe('ordinary')
  })

  it('a touched tree is inside only when every file it can hold is', () => {
    expect(visualPaths(ADAPTER, ['look/**']).kind).toBe('visual')
    expect(visualPaths(ADAPTER, ['look/forms/**']).kind).toBe('visual')
    expect(visualPaths(ADAPTER, ['pages/**']).kind).toBe('ordinary')
    expect(visualPaths({ ...ADAPTER, styles: ['look/*'] }, ['look/**']).kind).toBe('ordinary')
  })
})

describe('the visual line of a card', () => {
  it('names the local gate and the geometry witness', () => {
    const line = visualLineOf(ADAPTER, [STYLE.path], [GEOMETRY])
    expect(line).toMatch(/^visual: sample — /)
    expect(line).toContain('style lint and the affected tests')
    expect(line).toContain('full quality stays in CI')
    expect(line).toContain('geometry witness: W7')
  })

  it('reads a geometry witness from its command, with or without an id', () => {
    expect(geometryWitnessOf(['`pnpm test`', GEOMETRY])).toBe('W7')
    expect(geometryWitnessOf(['`node geometry-witness.mjs --page /` exits 0'])).toBe('node geometry-witness.mjs --page /')
    expect(geometryWitnessOf(['run geometry-witness.mjs by hand'])).toBeNull()
  })

  it('follows the task on a line of its own, and with no line the task is unchanged', () => {
    expect(withVisualLine('Widen the field.\n', null)).toBe('Widen the field.\n')
    expect(withVisualLine('Widen the field.\n', 'visual: derived')).toBe('Widen the field.\n\nvisual: derived')
  })
})

describe('the adapter record', () => {
  it('is read from construct.json, then from the attach record', () => {
    const attached = { ...ADAPTER, name: 'attached' }
    const files = (manifest: unknown, attach: unknown) => (file: string): string => JSON.stringify(file === 'construct.json' ? manifest : attach)
    expect(declaredVisual(files({ visual: ADAPTER }, { visual: attached }))).toEqual(ADAPTER)
    expect(declaredVisual(files({}, { recordVersion: 4, visual: attached }))).toEqual(attached)
    expect(declaredVisual(() => '{ not json')).toBeNull()
  })

  it('styles alone need no markup and no pattern', () => {
    expect(upgradeManifest({ visual: { name: 'plain', styles: ['look/**'] } }).visual).toEqual({ name: 'plain', styles: ['look/**'], markup: [], logic: [] })
  })

  it.each([
    ['no name', { ...ADAPTER, name: ' ' }],
    ['no path', { ...ADAPTER, styles: [], markup: [] }],
    ['markup with no logic pattern', { ...ADAPTER, logic: [] }],
    ['a pattern that does not compile', { ...ADAPTER, logic: ['('] }],
    ['an empty pattern', { ...ADAPTER, logic: [''] }],
    ['styles that are no list', { ...ADAPTER, styles: 'look/**' }],
    ['markup that is no list', { ...ADAPTER, markup: 'pages/**' }],
  ])('with %s is no adapter', (_what, visual) => {
    expect(upgradeManifest({ visual }).visual).toBeUndefined()
  })
})
