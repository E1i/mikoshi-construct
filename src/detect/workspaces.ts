import type { WorkspacePackage } from './report.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const TOP_LEVEL_PACKAGES_KEY = /^packages:(.*)$/m
const EMPTY_FLOW_SEQUENCE = /^\[\s*\]$/
const BLOCK_SEQUENCE_ENTRY = /^[ \t]+-[ \t]*\S/

function readIfPresent(file: string): string | null {
  if (!existsSync(file))
    return null
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

function startsBlockSequence(rest: string): boolean {
  for (const line of rest.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#'))
      continue
    return BLOCK_SEQUENCE_ENTRY.test(line)
  }
  return false
}

export function declaresPnpmPackages(dir: string): boolean {
  const content = readIfPresent(path.join(dir, 'pnpm-workspace.yaml'))
  if (content == null)
    return false
  const match = TOP_LEVEL_PACKAGES_KEY.exec(content)
  if (match == null)
    return false
  const inline = match[1].trim()
  if (inline.startsWith('['))
    return !EMPTY_FLOW_SEQUENCE.test(inline)
  if (inline !== '')
    return false
  return startsBlockSequence(content.slice(match.index + match[0].length))
}

const WEB_ENTRY_PAGE = 'index.html'
const WEB_DEPENDENCIES = ['vite', 'vue', 'react-dom', 'preact', 'svelte', 'solid-js', '@angular/core', 'astro', 'next', 'nuxt']

function declaredDependencies(dir: string): Set<string> {
  try {
    const { dependencies, devDependencies } = JSON.parse(readIfPresent(path.join(dir, 'package.json')) ?? '{}') as { dependencies?: object, devDependencies?: object }
    return new Set([...Object.keys(dependencies ?? {}), ...Object.keys(devDependencies ?? {})])
  }
  catch {
    return new Set()
  }
}

export function webSignsOf(dir: string): string[] {
  const declared = declaredDependencies(dir)
  return [
    ...existsSync(path.join(dir, WEB_ENTRY_PAGE)) ? [WEB_ENTRY_PAGE] : [],
    ...WEB_DEPENDENCIES.filter(name => declared.has(name)),
  ]
}

export function webPackageDirs(packages: Pick<WorkspacePackage, 'dir' | 'webSigns'>[]): string[] {
  return packages.filter(pkg => pkg.webSigns.length > 0).map(pkg => pkg.dir)
}

export function declaresNpmWorkspaces(dir: string): boolean {
  const content = readIfPresent(path.join(dir, 'package.json'))
  if (content == null)
    return false
  let workspaces: unknown
  try {
    ({ workspaces } = JSON.parse(content) as { workspaces?: unknown })
  }
  catch {
    return false
  }
  if (Array.isArray(workspaces))
    return workspaces.length > 0
  const packages = (workspaces as { packages?: unknown } | null)?.packages
  return Array.isArray(packages) && packages.length > 0
}
