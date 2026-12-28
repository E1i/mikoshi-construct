import process from 'node:process'
import { fileURLToPath } from 'node:url'

export async function handToRoot(root: URL): Promise<void> {
  process.argv[1] = fileURLToPath(root)
  await import(root.href)
}
