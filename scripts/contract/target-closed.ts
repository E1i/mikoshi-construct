import type { ModuleGraphSpec } from './factory/modules.js'
import { boundaryReport } from './module-graph/boundary.js'
import { readAliases } from './module-graph/imports.js'
import { ownerOf, sourceFiles } from './module-graph/ownership.js'
import { sqlSites, SymbolReader } from './target-closed-symbols.js'

export const TARGET_CLOSED_SPEC = 'contract/target-closed.spec.json'

const ROOT_HOLDER = 'composition root'
const UNOWNED = 'unowned'
const CONTRACT = 'contract:'
const EXCLUSION = 'exclusion:'
const NO_OWNED_TABLE = 'sqlite_sequence'

export interface Landed { file: string, symbols: string[], to: string, from?: string, pattern: string, why: string, fixes?: string }
export interface TargetSpec {
  layers: Record<string, string[]>
  layerOrder: string[]
  sameRankLayers: string[]
  tool: string
  merge: Record<string, string>
  fileMoves: [string, string, string][]
  newRoots: [string, string][]
  tableOwners: Record<string, string>
  landed: Landed[]
}

export interface DeliveryBoundary { entries: readonly string[], shared: readonly string[], factorySource: string }

export interface TargetViolation { from: string, to: string, a: string, b: string, reason: string, via: string }
export interface Crossing { from: string, to: string, via: string, reason: string }
export interface TargetClosedReport {
  problems: string[]
  violations: TargetViolation[]
  scc: string[][]
  delivery: Crossing[]
  shipped: string[]
}

interface Edge { from: string, to: string, via: string, typeOnly: boolean }

function ranksOf(spec: TargetSpec): { rank: Map<string, number>, layerOf: Map<string, string> } {
  const rank = new Map<string, number>()
  const layerOf = new Map<string, string>()
  let next = 0
  for (const layer of spec.layerOrder) {
    const sameRank = spec.sameRankLayers.includes(layer)
    for (const module of spec.layers[layer] ?? []) {
      layerOf.set(module, layer)
      rank.set(module, sameRank ? next : next++)
    }
    if (sameRank)
      next++
  }
  return { rank, layerOf }
}

class TargetModel {
  readonly problems: string[] = []
  private readonly reader: SymbolReader
  private readonly files: string[]
  private readonly known: Set<string>
  private readonly roots: Set<string>
  private readonly rank: Map<string, number>
  private readonly layerOf: Map<string, string>

  constructor(private readonly root: string, private readonly graph: ModuleGraphSpec, private readonly spec: TargetSpec) {
    this.reader = new SymbolReader(root)
    this.files = sourceFiles(root)
    this.known = new Set(this.files)
    this.roots = new Set([...graph.composition_roots, ...spec.newRoots.map(([file]) => file)])
    ;({ rank: this.rank, layerOf: this.layerOf } = ranksOf(spec))
    this.readLanded()
  }

  fileModule(file: string): string {
    if (this.roots.has(file))
      return ROOT_HOLDER
    for (const [prefix, to] of this.spec.fileMoves) {
      if (prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix)
        return to
    }
    const holder = ownerOf(this.graph, file)[0] ?? UNOWNED
    return this.spec.merge[holder] ?? holder
  }

  private moduleOf(node: string): string {
    return node.startsWith(CONTRACT) ? node.slice(CONTRACT.length) : this.fileModule(node)
  }

  private readLanded(): void {
    for (const landed of this.spec.landed) {
      if (!this.known.has(landed.file)) {
        this.problems.push(`landed: no file ${landed.file}`)
        continue
      }
      const here = this.reader.of(landed.file)
      const from = landed.from !== undefined && this.known.has(landed.from) ? this.reader.of(landed.from) : undefined
      for (const name of landed.symbols) {
        if (!here.decls.has(name))
          this.problems.push(`landed: ${landed.file} has no top-level ${name}`)
        if (from?.decls.has(name) === true)
          this.problems.push(`landed: ${landed.from} still declares ${name}`)
      }
      if (this.fileModule(landed.file) !== landed.to)
        this.problems.push(`landed: ${landed.file} is a file of ${this.fileModule(landed.file)}, not ${landed.to}`)
    }
  }

  importEdges(): Edge[] {
    return boundaryReport(this.root, this.graph, readAliases(this.root)).graph.map(edge => ({ from: edge.from, to: edge.to, via: 'import', typeOnly: edge.kinds.every(kind => kind === 'type') }))
  }

  readEdges(): Edge[] {
    const edges: Edge[] = []
    for (const site of sqlSites(this.files.filter(file => this.rank.has(this.fileModule(file))), this.reader)) {
      const owner = this.spec.tableOwners[site.table]
      if (owner === undefined || site.table === NO_OWNED_TABLE || site.op !== 'read' || this.fileModule(site.file) === owner)
        continue
      edges.push({ from: site.file, to: `${CONTRACT}${owner}`, via: `read ${site.table} ${site.file}:${site.line}`, typeOnly: false })
    }
    return edges
  }

  private mayUse(a: string, b: string): boolean {
    return this.rank.has(a) && this.rank.has(b) && this.rank.get(b)! < this.rank.get(a)!
  }

  private reasonOf(edge: Edge, a: string, b: string): string | null {
    if (b === ROOT_HOLDER)
      return this.graph.composition_imports[edge.to]?.includes(edge.from) === true ? null : 'into-composition-root'
    if (b === this.spec.tool)
      return 'into-tool'
    if (b.startsWith(EXCLUSION))
      return null
    if (!this.rank.has(b))
      return `into-${b}`
    if (this.mayUse(a, b))
      return null
    if (this.layerOf.get(a) !== this.layerOf.get(b))
      return 'upward-across-layers'
    return this.spec.sameRankLayers.includes(this.layerOf.get(a)!) ? 'same-rank' : 'upward-in-layer'
  }

  violations(edges: readonly Edge[]): TargetViolation[] {
    const seen = new Set<string>()
    const out: TargetViolation[] = []
    for (const edge of edges) {
      const [a, b] = [this.moduleOf(edge.from), this.moduleOf(edge.to)]
      if (a === b || !this.rank.has(a))
        continue
      const reason = this.reasonOf(edge, a, b)
      const key = `${edge.from}>${edge.to}>${edge.via}`
      if (reason === null || seen.has(key))
        continue
      seen.add(key)
      out.push({ from: edge.from, to: edge.to, a, b, reason, via: edge.via })
    }
    return out
  }

  scc(edges: readonly Edge[]): string[][] {
    const adjacent = new Map<string, Set<string>>([...this.rank.keys()].map(module => [module, new Set<string>()]))
    for (const edge of edges) {
      const [a, b] = [this.moduleOf(edge.from), this.moduleOf(edge.to)]
      if (a !== b && adjacent.has(a) && adjacent.has(b))
        adjacent.get(a)!.add(b)
    }
    return tarjan(adjacent)
  }
}

function delivery(imports: readonly Edge[], boundary: DeliveryBoundary): { crossings: Crossing[], shipped: string[] } {
  const runtimeOut = new Map<string, Edge[]>()
  for (const edge of imports.filter(e => !e.typeOnly)) runtimeOut.set(edge.from, [...runtimeOut.get(edge.from) ?? [], edge])
  const shipped = new Set<string>()
  const pending = [...boundary.entries]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (shipped.has(next))
      continue
    shipped.add(next)
    for (const edge of runtimeOut.get(next) ?? []) pending.push(edge.to)
  }
  const crossings: Crossing[] = []
  for (const from of [...shipped].sort()) {
    for (const edge of runtimeOut.get(from) ?? []) {
      if (edge.to.startsWith(boundary.factorySource) && !boundary.shared.includes(edge.to))
        crossings.push({ from, to: edge.to, via: edge.via, reason: `${boundary.factorySource} file outside SHARED_WITH_THE_PRODUCT` })
    }
  }
  return { crossings, shipped: [...shipped].sort() }
}

function tarjan(adjacent: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const out: string[][] = []
  const visit = (node: string): void => {
    index.set(node, index.size)
    low.set(node, index.get(node)!)
    stack.push(node)
    onStack.add(node)
    for (const next of adjacent.get(node)!) {
      if (!index.has(next)) {
        visit(next)
        low.set(node, Math.min(low.get(node)!, low.get(next)!))
      }
      else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node)!, index.get(next)!))
      }
    }
    if (low.get(node) !== index.get(node))
      return
    const component: string[] = []
    let member: string
    do {
      member = stack.pop()!
      onStack.delete(member)
      component.push(member)
    } while (member !== node)
    if (component.length > 1)
      out.push(component.sort())
  }
  for (const node of adjacent.keys()) {
    if (!index.has(node))
      visit(node)
  }
  return out
}

export function targetClosed(root: string, graph: ModuleGraphSpec, spec: TargetSpec, boundary: DeliveryBoundary): TargetClosedReport {
  const model = new TargetModel(root, graph, spec)
  const imports = model.importEdges()
  const edges = [...imports, ...model.readEdges()]
  const { crossings, shipped } = delivery(imports, boundary)
  return { problems: model.problems, violations: model.violations(edges), scc: model.scc(edges), delivery: crossings, shipped }
}

export function targetClosedLines(report: TargetClosedReport): string[] {
  return [
    ...report.problems.map(problem => `[spec] ${problem}`),
    ...report.scc.map(component => `[scc] ${component.join(', ')}`),
    ...report.violations.map(v => `[${v.reason}] ${v.a} > ${v.b}: ${v.from} -> ${v.to} (${v.via})`),
    ...report.delivery.map(c => `[delivery-boundary] ${c.from} -> ${c.to} (${c.via}): ${c.reason}`),
  ]
}
