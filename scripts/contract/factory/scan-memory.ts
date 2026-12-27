import type ts from 'typescript'

export type Constants = ReadonlyMap<string, string>

type ReadOf<T> = (source: ts.SourceFile) => T

function readOnce<T extends object>(known: WeakMap<ts.SourceFile, T>, source: ts.SourceFile, read: ReadOf<T>): T {
  const remembered = known.get(source)
  if (remembered !== undefined)
    return remembered
  const value = read(source)
  known.set(source, value)
  return value
}

export class ScanMemory {
  readonly #literals = new WeakMap<ts.SourceFile, readonly string[]>()
  readonly #constants = new WeakMap<ts.SourceFile, Constants>()
  readonly #namesRun = new WeakMap<ts.SourceFile, ReadonlySet<string>>()
  #constructCommand: RegExp | undefined

  literalsOf(source: ts.SourceFile, read: ReadOf<readonly string[]>): readonly string[] {
    return readOnce(this.#literals, source, read)
  }

  constantsOf(source: ts.SourceFile, read: ReadOf<Constants>): Constants {
    return readOnce(this.#constants, source, read)
  }

  namesRunIn(source: ts.SourceFile, read: ReadOf<ReadonlySet<string>>): ReadonlySet<string> {
    return readOnce(this.#namesRun, source, read)
  }

  constructCommand(read: () => RegExp): RegExp {
    this.#constructCommand ??= read()
    return this.#constructCommand
  }
}
