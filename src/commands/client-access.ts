import type { LimitPlace } from './limit.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { checkoutRootOf, repositoryConfigFileOf } from '../../scripts/core/layout/bus-path.js'

export type AccessGap = 'git-name' | 'git-email' | 'gh-login'

type IdentityKey = 'name' | 'email'

const SECTION_OPENS = '['
const SECTION_CLOSES = ']'
const VALUE_FOLLOWS = '='
const AFTER_THE_SECTION_NAME = /[\s"]/
const TRAILING_COMMENT = /\s[#;].*$/
const QUOTES = /^"(.*)"$/
const INCLUDING_SECTIONS = ['include', 'includeif']
const GH_ACCOUNT_LINE = /^\s+(?:user|oauth_token):\s*\S/m
const GH_TOKEN_VARIABLES = ['GH_TOKEN', 'GITHUB_TOKEN']
const IDENTITY_VARIABLES: Readonly<Record<IdentityKey, readonly string[]>> = {
  name: ['GIT_AUTHOR_NAME', 'GIT_COMMITTER_NAME'],
  email: ['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL'],
}

interface Setting {
  section: string
  key: string
  value: string
}

function textOf(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return ''
  }
}

function settingsOf(text: string): Setting[] {
  let section = ''
  return text.split('\n').map(line => line.trim()).flatMap((line) => {
    const closes = line.startsWith(SECTION_OPENS) ? line.indexOf(SECTION_CLOSES) : -1
    if (closes !== -1)
      section = line.slice(1, closes).trim().split(AFTER_THE_SECTION_NAME)[0]!.toLowerCase()
    const setting = line.slice(closes + 1)
    const equals = setting.indexOf(VALUE_FOLLOWS)
    return equals === -1 ? [] : [{ section, key: setting.slice(0, equals).trim().toLowerCase(), value: setting.slice(equals + 1).replace(TRAILING_COMMENT, '').trim().replace(QUOTES, '$1') }]
  })
}

function includedFile(named: string, from: string, home: string): string {
  return named.startsWith('~/') ? path.join(home, named.slice(2)) : path.resolve(path.dirname(from), named)
}

function settingsReachedFrom(file: string, home: string, seen: Set<string> = new Set()): Setting[] {
  if (seen.has(file))
    return []
  seen.add(file)
  return settingsOf(textOf(file)).flatMap(setting => INCLUDING_SECTIONS.includes(setting.section) && setting.key === 'path'
    ? settingsReachedFrom(includedFile(setting.value, file, home), home, seen)
    : [setting])
}

function configHome({ env, home }: LimitPlace): string {
  return env.XDG_CONFIG_HOME || path.join(home, '.config')
}

function gitConfigFiles(dir: string, place: LimitPlace): string[] {
  const { env, home } = place
  const own = env.GIT_CONFIG_GLOBAL === undefined ? [path.join(configHome(place), 'git', 'config'), path.join(home, '.gitconfig')] : [env.GIT_CONFIG_GLOBAL]
  return [env.GIT_CONFIG_SYSTEM ?? '/etc/gitconfig', ...own, repositoryConfigFileOf(checkoutRootOf(dir))]
}

function ghHasALogin(place: LimitPlace): boolean {
  const folder = place.env.GH_CONFIG_DIR || path.join(configHome(place), 'gh')
  return GH_TOKEN_VARIABLES.some(name => place.env[name]) || GH_ACCOUNT_LINE.test(textOf(path.join(folder, 'hosts.yml')))
}

export function accessGaps(dir: string, place: LimitPlace): AccessGap[] {
  const settings = gitConfigFiles(dir, place).flatMap(file => settingsReachedFrom(file, place.home))
  const identified = (key: IdentityKey): boolean =>
    IDENTITY_VARIABLES[key].every(name => place.env[name]) || settings.some(setting => setting.section === 'user' && setting.key === key && setting.value !== '')
  return [
    ...(identified('name') ? [] : ['git-name'] as const),
    ...(identified('email') ? [] : ['git-email'] as const),
    ...(ghHasALogin(place) ? [] : ['gh-login'] as const),
  ]
}
