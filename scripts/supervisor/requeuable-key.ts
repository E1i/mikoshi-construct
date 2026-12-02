export interface TaskOnTheCard {
  task_key: string
  queue: string
  pr: number | null
  head: string | null
}

export interface StuckCard {
  movers: readonly string[]
  pr: number | null
  head: string | null
}

export function requeuableKeyOf<Task extends TaskOnTheCard>(tasks: readonly Task[], card: StuckCard, requeuable: (task: Task) => boolean): string | null {
  const own = tasks.filter(task => card.movers.includes(task.queue) && task.pr === card.pr && task.head === card.head && requeuable(task))
  return own.at(-1)?.task_key ?? null
}
