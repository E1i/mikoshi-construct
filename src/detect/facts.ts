import { detectExisting } from './existing.js'
import { detectWorkspaceDirs, detectWorkspacePackages } from './layout.js'
import { webPackageDirs, webSignsOf } from './workspaces.js'

export function factsTheRepositoryEstablishes(root: string): Record<string, string> {
  const { compositionDir } = detectExisting(root)
  const rootPackage = { dir: '.', webSigns: webSignsOf(root) }
  const webPackages = webPackageDirs([rootPackage, ...detectWorkspacePackages(root, detectWorkspaceDirs(root))])
  return {
    ...compositionDir == null ? {} : { compositionDir },
    ...webPackages.length === 0 ? {} : { webPackages: webPackages.join(',') },
  }
}
