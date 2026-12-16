import { isVisible } from './browser-witness.mjs'

const EXIT_HOLDS = 0
const EXIT_FALSE = 1
const EXIT_UNOBSERVED = 127
const BOXES_SHOWN = 12
const ABSENT = 'absent'

function describeBox(element) {
  const [x, y, width, height] = [element.x, element.y, element.width, element.height].map(Math.round)
  return `${element.name} ${x},${y} ${width}x${height}`
}

export function compareGeometry(before, after) {
  const [was, is] = [before, after].map(side => side.elements.filter(isVisible).map(describeBox))
  const boxes = Array.from({ length: Math.max(was.length, is.length) }, (_, index) => ({ before: was[index] ?? ABSENT, after: is[index] ?? ABSENT }))
    .filter(box => box.before !== box.after)
  return {
    differs: boxes.length > 0 || before.scrollWidth !== after.scrollWidth,
    boxes,
    counts: [was.length, is.length],
    scrollWidths: [before.scrollWidth, after.scrollWidth],
  }
}

function describeDifference({ page, width, comparison }) {
  const { boxes, counts, scrollWidths } = comparison
  return [
    `DIFF ${page} @${width}: ${boxes.length} boxes, count ${counts.join('/')}, scroll width ${scrollWidths.join('/')}`,
    ...boxes.slice(0, BOXES_SHOWN).map(box => `   ${box.before}  ->  ${box.after}`),
  ]
}

export function geometryVerdict(observations, affectedPages) {
  const unloaded = observations.filter(({ before, after }) => before === null || after === null)
  const compared = observations
    .filter(observation => !unloaded.includes(observation))
    .map(({ page, width, before, after }) => ({ page, width, comparison: compareGeometry(before, after) }))
  const differing = compared.filter(({ comparison }) => comparison.differs)
  const outside = differing.filter(({ page }) => !affectedPages.includes(page))
  const report = [
    ...unloaded.map(({ page, width, before, after }) => `could not load ${page} @${width} on ${[before === null ? 'the base' : '', after === null ? 'the head' : ''].filter(Boolean).join(' and ')}`),
    ...differing.flatMap(describeDifference),
    `compared ${compared.length} page-widths, ${outside.length} differ outside the affected pages`,
  ]
  if (unloaded.length > 0 || compared.length === 0)
    return { code: EXIT_UNOBSERVED, report }
  return { code: outside.length === 0 ? EXIT_HOLDS : EXIT_FALSE, report }
}
