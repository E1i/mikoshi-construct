import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts/construct/geometry-witness.mjs')

interface Box { name: string, x: number, y: number, width: number, height: number, display: string, visibility: string }

interface Side { elements: Box[], scrollWidth: number }

interface Observation { page: string, width: number, before: Side | null, after: Side | null }

interface Verdict { code: number, report: string[] }

const { geometryVerdict } = await import(pathToFileURL(SCRIPT).href) as {
  geometryVerdict: (observations: Observation[], affectedPages: string[]) => Verdict
}

function box(changes: Partial<Box> = {}): Box {
  return { name: 'main', x: 0, y: 10, width: 390, height: 200, display: 'block', visibility: 'visible', ...changes }
}

function side(elements: Box[] = [box()], scrollWidth = 390): Side {
  return { elements, scrollWidth }
}

function observed(page: string, before: Side | null, after: Side | null): Observation {
  return { page, width: 390, before, after }
}

const MOVED = side([box({ y: 14 })])

describe('the geometry verdict over a base and a head', () => {
  it('a page outside the affected ones that moved fails the witness and is named', () => {
    const verdict = geometryVerdict([observed('/changed', side(), MOVED), observed('/other', side(), MOVED), observed('/same', side(), side())], ['/changed'])

    expect(verdict).toEqual({
      code: 1,
      report: [
        'DIFF /changed @390: 1 boxes, count 1/1, scroll width 390/390',
        '   main 0,10 390x200  ->  main 0,14 390x200',
        'DIFF /other @390: 1 boxes, count 1/1, scroll width 390/390',
        '   main 0,10 390x200  ->  main 0,14 390x200',
        'compared 3 page-widths, 1 differ outside the affected pages',
      ],
    })
  })

  it('a difference on an affected page alone holds', () => {
    const verdict = geometryVerdict([observed('/changed', side(), MOVED), observed('/same', side(), side())], ['/changed'])

    expect(verdict.code).toBe(0)
    expect(verdict.report[0]).toContain('DIFF /changed @390')
    expect(verdict.report.at(-1)).toBe('compared 2 page-widths, 0 differ outside the affected pages')
  })

  it('nothing compared is never a pass', () => {
    expect(geometryVerdict([], [])).toEqual({ code: 127, report: ['compared 0 page-widths, 0 differ outside the affected pages'] })
    expect(geometryVerdict([observed('/gone', null, null)], ['/gone'])).toEqual({
      code: 127,
      report: ['could not load /gone @390 on the base and the head', 'compared 0 page-widths, 0 differ outside the affected pages'],
    })
  })

  it.each([
    ['the base', null, side()],
    ['the head', side(), null],
  ])('a page that did not load on %s is unobserved, even beside a page that moved', (name, before, after) => {
    const verdict = geometryVerdict([observed('/gone', before, after), observed('/other', side(), MOVED)], [])

    expect(verdict.code).toBe(127)
    expect(verdict.report[0]).toBe(`could not load /gone @390 on ${name}`)
    expect(verdict.report.at(-1)).toBe('compared 1 page-widths, 1 differ outside the affected pages')
  })

  it('a scroll width that changed differs with every box in place', () => {
    const verdict = geometryVerdict([observed('/wide', side(), side([box()], 412))], [])

    expect(verdict).toEqual({ code: 1, report: ['DIFF /wide @390: 0 boxes, count 1/1, scroll width 390/412', 'compared 1 page-widths, 1 differ outside the affected pages'] })
  })

  it('a move below one rounded pixel and a hidden element are no difference', () => {
    const head = side([box({ y: 10.3 }), box({ name: 'dialog', display: 'none' })])

    expect(geometryVerdict([observed('/same', side(), head)], []).code).toBe(0)
  })

  it('an element on one side only is named against absent', () => {
    const added = side([box(), box({ name: 'footer', y: 210 })])

    expect(geometryVerdict([observed('/more', side(), added)], []).report[1]).toBe('   absent  ->  footer 0,210 390x200')
    expect(geometryVerdict([observed('/less', added, side())], []).report[1]).toBe('   footer 0,210 390x200  ->  absent')
  })

  it('shows the first twelve differing boxes and counts them all', () => {
    const many = (y: number) => side(Array.from({ length: 15 }, (_, index) => box({ name: `p${index}`, y })))
    const { report } = geometryVerdict([observed('/long', many(0), many(1))], [])

    expect(report[0]).toContain('15 boxes')
    expect(report).toHaveLength(14)
    expect(report[12]).toContain('p11 ')
  })
})
