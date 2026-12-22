export class StartPick {
  constructor(private readonly top: string) {}

  startsFirst(priority: string | null): boolean {
    return priority === this.top
  }

  firstToStart<T extends { priority: string | null }>(waiting: readonly T[]): T[] {
    return [...waiting.filter(each => this.startsFirst(each.priority)), ...waiting.filter(each => !this.startsFirst(each.priority))]
  }

  firstLeases(queued: readonly number[], priorityOf: (cardId: number) => string | null): number[] {
    return queued.filter(cardId => this.startsFirst(priorityOf(cardId)))
  }
}
