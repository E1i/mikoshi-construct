import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts/construct/geometry-witness.mjs')

interface Box { name: string, x: number, y: number, width: number, height: number, display: string, visibility: string }

interface Side { elements: Box[], scrollWidth: number }

interface Unloaded { unloaded: string }

interface Case { page: string, state?: string, script?: string, width: number }

interface Observation extends Case { before: Side | Unloaded, after: Side | Unloaded, shots?: string[] }

interface Opened { seen: Side | Unloaded, shoot: (file: string) => Promise<void>, close: () => Promise<void> }

interface Options { base: string, head: string, cases: Case[], affectedPages: string[], ignored: string[], shots: string, readyTimeoutSeconds: number }

interface Verdict { code: number, report: string[] }

const { geometryVerdict, observeCases, parseArguments, serveDirectory } = await import(pathToFileURL(SCRIPT).href) as {
  geometryVerdict: (observations: Observation[], affectedPages: string[]) => Verdict
  observeCases: (run: { cases: Case[], affectedPages: string[], directory: string, open: (at: number, item: Case) => Promise<Opened> }) => Promise<Observation[]>
  parseArguments: (argv: string[]) => Options
  serveDirectory: (source: string) => Promise<{ url: string, stop: () => Promise<void> }>
}

function box(changes: Partial<Box> = {}): Box {
  return { name: 'main', x: 0, y: 10, width: 390, height: 200, display: 'block', visibility: 'visible', ...changes }
}

function side(elements: Box[] = [box()], scrollWidth = 390): Side {
  return { elements, scrollWidth }
}

function observed(page: string, before: Side | Unloaded, after: Side | Unloaded): Observation {
  return { page, width: 390, before, after }
}

const MISSING = { unloaded: 'HTTP 404' }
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
    expect(geometryVerdict([observed('/gone', MISSING, MISSING)], ['/gone'])).toEqual({
      code: 127,
      report: ['could not load /gone @390 on the base (HTTP 404) and the head (HTTP 404)', 'compared 0 page-widths, 0 differ outside the affected pages'],
    })
  })

  it.each([
    ['the base', MISSING, side()],
    ['the head', side(), MISSING],
  ])('a page that did not load on %s is unobserved, even beside a page that moved', (name, before, after) => {
    const verdict = geometryVerdict([observed('/gone', before, after), observed('/other', side(), MOVED)], [])

    expect(verdict.code).toBe(127)
    expect(verdict.report[0]).toBe(`could not load /gone @390 on ${name} (HTTP 404)`)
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

  it('a renamed class in the same place is no difference', () => {
    expect(geometryVerdict([observed('/same', side([box({ name: 'main.old' })]), side([box({ name: 'main.new' })]))], []).code).toBe(0)
  })

  it('a state names its case and the screenshots are printed', () => {
    const { report } = geometryVerdict([{ ...observed('/menu', side([]), side()), state: 'open', shots: ['a.png'] }], [])

    expect(report[0]).toContain('DIFF /menu (open) @390')
    expect(report).toContain('screenshot a.png')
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

describe('the cases of a run', () => {
  const closed: string[] = []

  function opener(sides: Record<string, [Side | Unloaded, Side | Unloaded]>, shoot = async () => {}) {
    return async (at: number, { page }: Case): Promise<Opened> => ({
      seen: sides[page]![at]!,
      shoot,
      close: async () => {
        closed.push(`${page}:${at}`)
      },
    })
  }

  it('shoots before and after of an affected page and of one that differs, and nothing else', async () => {
    const observations = await observeCases({
      cases: ['/affected', '/moved', '/same', '/gone'].map(page => ({ page, width: 390 })),
      affectedPages: ['/affected', '/gone'],
      directory: 'shots',
      open: opener({ '/affected': [side(), side()], '/moved': [side(), MOVED], '/same': [side(), side()], '/gone': [side(), MISSING] }),
    })

    expect(observations.map(({ shots }) => shots)).toEqual([
      [path.join('shots', '1-_affected-390-before.png'), path.join('shots', '1-_affected-390-after.png')],
      [path.join('shots', '2-_moved-390-before.png'), path.join('shots', '2-_moved-390-after.png')],
      [],
      [],
    ])
    expect(closed).toHaveLength(8)
  })

  it('a screenshot that cannot be written is unobserved and still closes both pages', async () => {
    closed.length = 0
    const open = opener({ '/moved': [side(), MOVED] }, async () => {
      throw new Error('disk full')
    })

    await expect(observeCases({ cases: [{ page: '/moved', width: 390 }], affectedPages: [], directory: 'shots', open })).rejects.toThrow('could not be written: disk full')
    expect(closed).toEqual(['/moved:0', '/moved:1'])
  })
})

describe('the command line', () => {
  const SOURCES = ['--base', 'old', '--head', 'serve {port}']

  it('crosses pages and states with the default widths', () => {
    const options = parseArguments([...SOURCES, '--page', '/', '--state', '/', 'open', 'toggle()', '--affected', '/', '--ignore', '.clock'])

    expect(options).toEqual({
      base: 'old',
      head: 'serve {port}',
      cases: [{ page: '/', width: 390 }, { page: '/', width: 1440 }, { page: '/', state: 'open', script: 'toggle()', width: 390 }, { page: '/', state: 'open', script: 'toggle()', width: 1440 }],
      affectedPages: ['/'],
      ignored: ['.clock'],
      shots: '.construct/browser',
      readyTimeoutSeconds: 30,
    })
  })

  it('takes the given widths in place of the default ones', () => {
    expect(parseArguments([...SOURCES, '--page', '/', '--at', '800']).cases).toEqual([{ page: '/', width: 800 }])
  })

  it.each([
    ['--base is required', ['--head', 'b', '--page', '/']],
    ['name the same source', ['--base', 'a', '--head', 'a', '--page', '/']],
    ['at least one --page', SOURCES],
    ['starts with /', [...SOURCES, '--page', 'about']],
    ['not among the compared pages', [...SOURCES, '--page', '/', '--affected', '/other']],
    ['whole pixels', [...SOURCES, '--page', '/', '--at', '1.5']],
    ['positive number', [...SOURCES, '--page', '/', '--at', '0']],
    ['needs 1 value', [...SOURCES, '--page']],
    ['unknown argument --pages', [...SOURCES, '--pages', '/']],
  ])('refuses with "%s"', (message, argv) => {
    expect(() => parseArguments(argv)).toThrow(message)
  })
})

describe('a built directory is served from inside itself only', () => {
  it('serves an index and a typed file, and answers 404 to a missing file and to a link that leaves it', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'geometry-built-'))
    const built = path.join(root, 'built')
    mkdirSync(built)
    writeFileSync(path.join(built, 'index.html'), '<p>home</p>')
    writeFileSync(path.join(built, 'site.css'), 'p {}')
    writeFileSync(path.join(root, 'outside.txt'), 'outside')
    symlinkSync(path.join(root, 'outside.txt'), path.join(built, 'link.txt'))
    const served = await serveDirectory(built)
    try {
      const [home, css, missing, link] = await Promise.all(['/', '/site.css', '/none', '/link.txt'].map(page => fetch(`${served.url}${page}`)))

      expect(await home!.text()).toBe('<p>home</p>')
      expect(css!.headers.get('content-type')).toContain('text/css')
      expect([home!.status, css!.status, missing!.status, link!.status]).toEqual([200, 200, 404, 404])
    }
    finally {
      await served.stop()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a directory that is not there is unobserved', async () => {
    await expect(serveDirectory('no-such-directory')).rejects.toThrow('neither a directory nor a serve command')
  })
})
