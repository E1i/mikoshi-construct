(() => {
  const KEYS = ['id', 'data-svc', 'data-card', 'data-gaps', 'data-agents', 'data-task', 'data-lane', 'data-slot-queue', 'data-family', 'data-event', 'data-node', 'data-cell', 'data-open']
  const keyOf = (node) => {
    if (node.nodeType !== 1)
      return null
    const name = KEYS.find(attribute => node.hasAttribute(attribute))
    return name === undefined ? null : `${node.nodeName}|${name}=${node.getAttribute(name)}`
  }
  const syncAttributes = (node, next) => {
    Array.from(node.attributes).forEach((attribute) => {
      if (!next.hasAttribute(attribute.name))
        node.removeAttribute(attribute.name)
    })
    Array.from(next.attributes).forEach((attribute) => {
      if (node.getAttribute(attribute.name) !== attribute.value)
        node.setAttribute(attribute.name, attribute.value)
    })
  }
  const patchNode = (node, next) => {
    if (node.nodeType !== 1) {
      if (node.nodeValue !== next.nodeValue)
        node.nodeValue = next.nodeValue
      return
    }
    syncAttributes(node, next)
    patchChildren(node, next)
  }
  const reusable = (node, next) => node !== null && node.nodeType === next.nodeType && node.nodeName === next.nodeName && keyOf(node) === null
  function patchChildren(parent, next) {
    const keyed = new Map()
    Array.from(parent.childNodes).forEach((child) => {
      const key = keyOf(child)
      if (key !== null && !keyed.has(key))
        keyed.set(key, child)
    })
    let cursor = parent.firstChild
    Array.from(next.childNodes).forEach((incoming) => {
      const key = keyOf(incoming)
      const match = key === null ? (reusable(cursor, incoming) ? cursor : null) : keyed.get(key) || null
      if (key !== null)
        keyed.delete(key)
      if (match === null) {
        parent.insertBefore(incoming, cursor)
        return
      }
      if (match === cursor)
        cursor = cursor.nextSibling
      else
        parent.insertBefore(match, cursor)
      if (match.nodeType !== 1 || !match.hasAttribute('data-terminal-live'))
        patchNode(match, incoming)
    })
    while (cursor !== null) {
      const after = cursor.nextSibling
      cursor.remove()
      cursor = after
    }
  }
  const patch = (slot, html) => {
    const template = document.createElement('template')
    template.innerHTML = html
    if (!template.content || !slot.childNodes) {
      slot.innerHTML = html
      return
    }
    patchChildren(slot, template.content)
  }
  window.BOARD_PATCH = patch
})()
