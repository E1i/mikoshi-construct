import { repositoryRoot } from '../core/layout/built-entry.js'
import { findSites, siteLine } from './factory/overlaps.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')

for (const site of findSites(REPO_ROOT))
  console.log(siteLine(site))
