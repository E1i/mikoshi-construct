const ELEMENT = 1
const TEXT = 3
const VOID_TAGS = new Set(['input'])
const TOKEN = /<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/g
const SELECTOR = /^([\w-]+)?((?:\.[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)(?::not\(([^)]*)\))?$/

class Leaf {
  parentNode: Tag | null = null

  constructor(readonly nodeType: number, readonly nodeName: string) {}

  get nextSibling(): Leaf | null {
    const siblings = this.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }

  get textContent(): string {
    return ''
  }

  cloneNode(_deep: boolean): Leaf {
    return this
  }

  remove(): void {
    if (this.parentNode !== null)
      this.parentNode.childNodes = this.parentNode.childNodes.filter(each => each !== this)
    this.parentNode = null
  }
}

export class Words extends Leaf {
  constructor(public nodeValue: string) {
    super(TEXT, '#text')
  }

  override get textContent(): string {
    return this.nodeValue
  }

  override cloneNode(): Words {
    return new Words(this.nodeValue)
  }
}

export interface Focus { active: Tag | null }

export class Tag extends Leaf {
  childNodes: Leaf[] = []
  readonly attrs = new Map<string, string>()
  value = ''
  scrollTop = 0
  open = false
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  src = ''

  constructor(tag: string, readonly focused: Focus) {
    super(ELEMENT, tag.toUpperCase())
  }

  get tagName(): string {
    return this.nodeName
  }

  get id(): string {
    return this.getAttribute('id') ?? ''
  }

  get content(): Tag | undefined {
    return this.nodeName === 'TEMPLATE' ? this : undefined
  }

  get attributes(): { name: string, value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }))
  }

  get dataset(): Record<string, string> {
    return Object.fromEntries([...this.attrs].filter(([name]) => name.startsWith('data-')).map(([name, value]) => [name.slice('data-'.length).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value]))
  }

  get children(): Tag[] {
    return this.childNodes.filter(child => child instanceof Tag)
  }

  get firstChild(): Leaf | null {
    return this.childNodes[0] ?? null
  }

  get isConnected(): boolean {
    return this.nodeName === 'BODY' || (this.parentNode?.isConnected ?? false)
  }

  override get textContent(): string {
    return this.childNodes.map(child => child.textContent).join('')
  }

  get innerHTML(): string {
    return this.textContent
  }

  set innerHTML(markup: string) {
    this.childNodes = []
    const open: Tag[] = [this]
    for (const [, closing, tag, attributes, text] of markup.matchAll(TOKEN)) {
      if (text !== undefined) {
        open.at(-1)!.appendChild(new Words(text))
        continue
      }
      if (closing !== undefined) {
        open.pop()
        continue
      }
      const element = new Tag(tag!, this.focused)
      for (const [, name, value] of (attributes ?? '').matchAll(ATTRIBUTE))
        element.setAttribute(name!, value ?? '')
      open.at(-1)!.appendChild(element)
      if (!VOID_TAGS.has(tag!))
        open.push(element)
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  override cloneNode(): Tag {
    const copy = new Tag(this.nodeName, this.focused)
    this.attrs.forEach((value, name) => copy.setAttribute(name, value))
    this.childNodes.forEach(child => copy.appendChild(child.cloneNode(true)))
    return copy
  }

  contains(node: Leaf | null): boolean {
    return node !== null && (node === this || this.contains(node.parentNode))
  }

  insertBefore(child: Leaf, before: Leaf | null): Leaf {
    if (child instanceof Tag && child.contains(this.focused.active))
      this.focused.active = null
    child.remove()
    const at = before === null ? -1 : this.childNodes.indexOf(before)
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child)
    child.parentNode = this
    return child
  }

  appendChild(child: Leaf): Leaf {
    return this.insertBefore(child, null)
  }

  prepend(child: Leaf): void {
    this.insertBefore(child, this.firstChild)
  }

  focus(): void {
    this.focused.active = this
  }

  matches(selector: string): boolean {
    return selector.split(/,\s*/).some((each) => {
      const [, tag, classes, attributes, not] = SELECTOR.exec(each) ?? []
      if (tag === undefined && classes === undefined)
        return false
      const own = (this.getAttribute('class') ?? '').split(' ')
      return (tag === undefined || tag.toUpperCase() === this.nodeName)
        && classes!.split('.').slice(1).every(name => own.includes(name))
        && [...attributes!.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) => this.hasAttribute(name!) && (value === undefined || this.getAttribute(name!) === value))
        && (not === undefined || !this.matches(not))
    })
  }

  closest(selector: string): Tag | null {
    return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null
  }

  descendants(): Tag[] {
    return this.children.flatMap(child => [child, ...child.descendants()])
  }

  querySelectorAll(selector: string): Tag[] {
    return this.descendants().filter(node => node.matches(selector))
  }

  querySelector(selector: string): Tag | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  addEventListener(): void {}

  getBoundingClientRect(): { height: number } {
    return { height: 0 }
  }

  showModal(): void {
    this.open = true
  }

  close(): void {
    this.open = false
  }
}
