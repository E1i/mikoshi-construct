export class Slot<T> {
  constructor(private readonly key: symbol) {}

  get(owner: object): T | undefined {
    return Object.getOwnPropertyDescriptor(owner, this.key)?.value as T | undefined
  }

  set(owner: object, value: T): void {
    Object.defineProperty(owner, this.key, { value, enumerable: false, configurable: true, writable: true })
  }

  delete(owner: object): void {
    Reflect.deleteProperty(owner, this.key)
  }
}
