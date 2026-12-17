import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { EXIT_FALSE, EXIT_HOLDS, EXIT_UNOBSERVED, freePort, isVisible, launchChrome, startServer, stopServer, Unobserved, UsageError, waitUntilReady } from './browser-witness.mjs'

const DEFAULT_WIDTHS = [390, 1440]
const VIEWPORT_HEIGHT = 900
const SETTLE_MS = 300
const READY_TIMEOUT_SECONDS = 30
const BOXES_SHOWN = 12
const ABSENT = 'absent'
const PORT_PLACEHOLDER = '{port}'
const DIRECTORY_INDEX = 'index.html'
const DEFAULT_SHOTS = '.construct/browser'
const SIDES = [
  { flag: '--base', title: 'the base', shot: 'before' },
  { flag: '--head', title: 'the head', shot: 'after' },
]
const VALUES_OF = {
  '--base': 1,
  '--head': 1,
  '--page': 1,
  '--state': 3,
  '--affected': 1,
  '--at': 1,
  '--ignore': 1,
  '--shots': 1,
  '--ready-timeout': 1,
}
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

const USAGE = [
  `usage: geometry-witness.mjs --base <source> --head <source> --page <path> [--page <path>]... [--affected <path>]... [--at <width>]...`,
  `  source: a built directory, or a serve command with ${PORT_PLACEHOLDER}`,
  '  pages: --state <path> <name> <script> adds a case of a page, measured after the script ran in it | --ignore <sel> skips the elements inside it',
  `  options: --at <width> (default ${DEFAULT_WIDTHS.join(' and ')}) | --shots <dir> (default ${DEFAULT_SHOTS}) | --ready-timeout <seconds> (default ${READY_TIMEOUT_SECONDS})`,
  '  exit: 0 no page outside the affected ones differs, 1 one does, 127 could not observe or a usage error',
].join('\n')

function isLoaded(side) {
  return side.unloaded === undefined
}

function roundedBox(element) {
  const [x, y, width, height] = [element.x, element.y, element.width, element.height].map(Math.round)
  return { name: element.name, place: `${x},${y} ${width}x${height}` }
}

function describeBox(box) {
  return box === undefined ? ABSENT : `${box.name} ${box.place}`
}

export function compareGeometry(before, after) {
  const [was, is] = [before, after].map(side => side.elements.filter(isVisible).map(roundedBox))
  const boxes = Array.from({ length: Math.max(was.length, is.length) }, (_, index) => ({ before: was[index], after: is[index] }))
    .filter(box => box.before?.place !== box.after?.place)
    .map(box => ({ before: describeBox(box.before), after: describeBox(box.after) }))
  return {
    differs: boxes.length > 0 || before.scrollWidth !== after.scrollWidth,
    boxes,
    counts: [was.length, is.length],
    scrollWidths: [before.scrollWidth, after.scrollWidth],
  }
}

function describeCase({ page, state, width }) {
  return `${page}${state === undefined ? '' : ` (${state})`} @${width}`
}

function describeDifference(observation) {
  const { boxes, counts, scrollWidths } = observation.comparison
  return [
    `DIFF ${describeCase(observation)}: ${boxes.length} boxes, count ${counts.join('/')}, scroll width ${scrollWidths.join('/')}`,
    ...boxes.slice(0, BOXES_SHOWN).map(box => `   ${box.before}  ->  ${box.after}`),
  ]
}

function describeUnloaded(observation) {
  const missing = [observation.before, observation.after]
    .flatMap((side, index) => isLoaded(side) ? [] : [`${SIDES[index].title} (${side.unloaded})`])
  return `could not load ${describeCase(observation)} on ${missing.join(' and ')}`
}

export function geometryVerdict(observations, affectedPages) {
  const unloaded = observations.filter(({ before, after }) => !isLoaded(before) || !isLoaded(after))
  const compared = observations
    .filter(observation => !unloaded.includes(observation))
    .map(observation => ({ ...observation, comparison: compareGeometry(observation.before, observation.after) }))
  const differing = compared.filter(({ comparison }) => comparison.differs)
  const outside = differing.filter(({ page }) => !affectedPages.includes(page))
  const report = [
    ...unloaded.map(describeUnloaded),
    ...differing.flatMap(describeDifference),
    ...observations.flatMap(({ shots = [] }) => shots.map(file => `screenshot ${file}`)),
    `compared ${compared.length} page-widths, ${outside.length} differ outside the affected pages`,
  ]
  if (unloaded.length > 0 || compared.length === 0)
    return { code: EXIT_UNOBSERVED, report }
  return { code: outside.length === 0 ? EXIT_HOLDS : EXIT_FALSE, report }
}

function positive(text, flag) {
  const number = Number(text)
  if (!(number > 0))
    throw new UsageError(`${flag} needs a positive number, got ${text}`)
  return number
}

function wholePixels(text) {
  const width = positive(text, '--at')
  if (!Number.isInteger(width))
    throw new UsageError(`--at needs whole pixels, got ${text}`)
  return width
}

function readFlags(argv) {
  const given = Object.fromEntries(Object.keys(VALUES_OF).map(flag => [flag, []]))
  let index = 0
  while (index < argv.length) {
    const flag = argv[index]
    if (!Object.hasOwn(VALUES_OF, flag))
      throw new UsageError(`unknown argument ${flag}`)
    const count = VALUES_OF[flag]
    const values = argv.slice(index + 1, index + 1 + count)
    if (values.length < count || values.some(value => value.startsWith('--')))
      throw new UsageError(`${flag} needs ${count} value${count === 1 ? '' : 's'}`)
    given[flag].push(values)
    index += 1 + count
  }
  return given
}

function sourceOf(given, flag) {
  const source = given[flag].at(-1)?.[0]
  if (source === undefined)
    throw new UsageError(`${flag} is required`)
  return source
}

export function parseArguments(argv) {
  const given = readFlags(argv)
  const [base, head] = SIDES.map(({ flag }) => sourceOf(given, flag))
  if (base === head)
    throw new UsageError('--base and --head name the same source')
  const pages = [
    ...[...new Set(given['--page'].flat())].map(page => ({ page })),
    ...given['--state'].map(([page, state, script]) => ({ page, state, script })),
  ]
  if (pages.length === 0)
    throw new UsageError('at least one --page or --state is required')
  const relative = pages.find(({ page }) => !page.startsWith('/'))
  if (relative !== undefined)
    throw new UsageError(`a page starts with /, got ${relative.page}`)
  const affectedPages = given['--affected'].flat()
  const unknown = affectedPages.find(affected => !pages.some(({ page }) => page === affected))
  if (unknown !== undefined)
    throw new UsageError(`--affected ${unknown} is not among the compared pages`)
  const widths = given['--at'].length === 0 ? DEFAULT_WIDTHS : [...new Set(given['--at'].flat().map(wholePixels))]
  return {
    base,
    head,
    cases: pages.flatMap(page => widths.map(width => ({ ...page, width }))),
    affectedPages,
    ignored: given['--ignore'].flat(),
    shots: given['--shots'].at(-1)?.[0] ?? DEFAULT_SHOTS,
    readyTimeoutSeconds: positive(given['--ready-timeout'].at(-1)?.[0] ?? READY_TIMEOUT_SECONDS, '--ready-timeout'),
  }
}

function firstLine(error) {
  return String(error.message).split('\n')[0]
}

async function fileUnder(root, requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname)
  const file = await realpath(path.join(root, pathname.endsWith('/') ? `${pathname}${DIRECTORY_INDEX}` : pathname))
  if (!file.startsWith(`${root}${path.sep}`))
    throw new Error(`${pathname} leaves the directory`)
  return file
}

function builtDirectory(source) {
  try {
    const root = realpathSync(source)
    if (statSync(root).isDirectory())
      return root
  }
  catch {}
  throw new Unobserved(`${source} is neither a directory nor a serve command with ${PORT_PLACEHOLDER}`)
}

export async function serveDirectory(source) {
  const root = builtDirectory(source)
  const server = http.createServer(async (request, response) => {
    try {
      const file = await fileUnder(root, request.url)
      const body = await readFile(file)
      response.writeHead(200, { 'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' })
      response.end(body)
    }
    catch {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: async () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

async function serveCommand(command, readyTimeoutSeconds) {
  const port = await freePort()
  const server = startServer(command, port)
  try {
    await waitUntilReady(server, port, readyTimeoutSeconds)
  }
  catch (error) {
    await stopServer(server)
    throw error
  }
  return { url: `http://127.0.0.1:${port}`, stop: () => stopServer(server) }
}

function serveSource(source, readyTimeoutSeconds) {
  return source.includes(PORT_PLACEHOLDER) ? serveCommand(source, readyTimeoutSeconds) : serveDirectory(source)
}

async function fontsReady() {
  await document.fonts.ready
}

function collect(ignored) {
  const elements = [...document.querySelectorAll('body, body *')]
    .filter(element => !ignored.some(selector => element.closest(selector) !== null))
    .map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      const { display, visibility } = getComputedStyle(element)
      return { name: [element.localName, ...element.classList].join('.'), x, y, width, height, display, visibility }
    })
  return { elements, scrollWidth: document.documentElement.scrollWidth }
}

async function look(page, url, { script }, ignored) {
  try {
    const response = await page.goto(url, { waitUntil: 'load' })
    if (response !== null && !response.ok())
      return { unloaded: `HTTP ${response.status()}` }
    await page.evaluate(fontsReady)
    await page.waitForTimeout(SETTLE_MS)
    if (script !== undefined) {
      await page.evaluate(script)
      await page.waitForTimeout(SETTLE_MS)
    }
    return await page.evaluate(collect, ignored)
  }
  catch (error) {
    return { unloaded: firstLine(error) }
  }
}

async function openInChrome(browser, origin, item, ignored) {
  const context = await browser.newContext({ viewport: { width: item.width, height: VIEWPORT_HEIGHT }, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const page = await context.newPage()
  return {
    seen: await look(page, `${origin}${item.page}`, item, ignored),
    shoot: file => page.screenshot({ path: file, fullPage: true }),
    close: () => context.close(),
  }
}

function shotName({ page, state, width }, index, side) {
  const slug = [page, state].filter(Boolean).join('-').replace(/[^\w.-]+/g, '_')
  return `${index + 1}-${slug}-${width}-${side.shot}.png`
}

async function shootSides(opened, item, index, directory) {
  const files = []
  for (const [at, side] of SIDES.entries()) {
    const file = path.join(directory, shotName(item, index, side))
    try {
      await opened[at].shoot(file)
    }
    catch (error) {
      throw new Unobserved(`screenshot ${file} could not be written: ${firstLine(error)}`)
    }
    files.push(file)
  }
  return files
}

export async function observeCases({ cases, affectedPages, directory, open }) {
  const observations = []
  for (const [index, item] of cases.entries()) {
    const opened = []
    try {
      for (const at of SIDES.keys())
        opened.push(await open(at, item))
      const [before, after] = opened.map(side => side.seen)
      const shown = isLoaded(before) && isLoaded(after) && (affectedPages.includes(item.page) || compareGeometry(before, after).differs)
      observations.push({ ...item, before, after, shots: shown ? await shootSides(opened, item, index, directory) : [] })
    }
    finally {
      for (const side of opened)
        await side.close()
    }
  }
  return observations
}

export function shotsDirectory(root) {
  const run = path.join(root, `${new Date().toISOString().replace(/[-:.]/g, '')}-${process.pid}`)
  try {
    mkdirSync(run, { recursive: true })
    return run
  }
  catch (error) {
    throw new Unobserved(`screenshots unavailable: ${error.message}`)
  }
}

export async function witness(options) {
  const served = []
  let browser
  try {
    for (const source of [options.base, options.head])
      served.push(await serveSource(source, options.readyTimeoutSeconds))
    browser = await launchChrome()
    const observations = await observeCases({
      cases: options.cases,
      affectedPages: options.affectedPages,
      directory: shotsDirectory(options.shots),
      open: (at, item) => openInChrome(browser, served[at].url, item, options.ignored),
    })
    return geometryVerdict(observations, options.affectedPages)
  }
  finally {
    await browser?.close().catch(() => {})
    for (const side of served)
      await side.stop()
  }
}

function isEntry() {
  return process.argv[1] != null && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
}

async function main() {
  try {
    const result = await witness(parseArguments(process.argv.slice(2)))
    process.stdout.write(`${result.report.join('\n')}\n`)
    process.exit(result.code)
  }
  catch (error) {
    if (error instanceof UsageError)
      process.stderr.write(`usage error: ${error.message}\n${USAGE}\n`)
    else
      process.stderr.write(`could not observe: ${error instanceof Unobserved ? error.message : (error.stack ?? error)}\n`)
    process.exit(EXIT_UNOBSERVED)
  }
}

if (isEntry())
  await main()
