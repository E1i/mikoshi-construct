(() => {
  const names = window.BOARD_NAMES
  const dialog = document.getElementById(names.drill)
  const content = document.getElementById(names.drillContent)
  const scroller = document.getElementById(names.backlogScroll)
  const view = { filter: '', scroll: 0, open: null, agents: {}, folds: {}, trees: {}, waitsTab: '' }
  let written = document.body.dataset.written
  let period = Number(document.body.dataset.tickMs)
  let due = null
  let pending = 0
  let loading = false
  let shownLoad = 0
  const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null
  const COUNT_MS = 600
  const WRITE_SLACK_MS = 1500
  const save = () => {
    try {
      localStorage.setItem(names.viewKey, JSON.stringify(view))
    }
    catch {}
  }
  try {
    const stored = JSON.parse(localStorage.getItem(names.viewKey) || '{}')
    const [text, number, object] = [value => typeof value === 'string', value => typeof value === 'number', value => value !== null && typeof value === 'object']
    Object.assign(view, Object.fromEntries(Object.entries({ filter: text, scroll: number, open: text, agents: object, folds: object, trees: object, waitsTab: text }).filter(([key, kind]) => kind(stored[key])).map(([key]) => [key, stored[key]])))
  }
  catch {}
  const stampWaits = () => {
    document.querySelectorAll('[data-waits-tab]').forEach((radio) => {
      if (view.waitsTab !== '' && radio.dataset.waitsTab === view.waitsTab)
        radio.checked = true
    })
  }
  document.addEventListener('change', (event) => {
    const radio = event.target.closest && event.target.closest('[data-waits-tab]')
    if (!radio || !radio.checked)
      return
    view.waitsTab = radio.dataset.waitsTab
    save()
  })
  let boardFilters = null
  const showFilter = (hash) => {
    const backlog = document.getElementById(names.backlog)
    if (!backlog)
      return
    const id = hash ? hash.slice(1) : ''
    const onTheBoard = boardFilters === null ? Boolean(id) && (written === '' || Boolean(document.getElementById(id))) : boardFilters.includes(id)
    if (onTheBoard)
      backlog.setAttribute(names.filterAttribute, hash.slice(1))
    else
      backlog.removeAttribute(names.filterAttribute)
  }
  showFilter(location.hash || view.filter)
  const daemon = { popped: null, by: null, touch: false, wasOpen: false }
  const daemonSlotOf = node => (node && node.closest && node.closest('[data-daemon-slot]')) || null
  const PANE_GAP_PX = 6
  const placePane = (slot, pane) => {
    const bay = slot.getBoundingClientRect()
    const [wide, high] = [document.documentElement.clientWidth, document.documentElement.clientHeight]
    const [width, height] = [pane.offsetWidth, pane.offsetHeight]
    const fitsBelow = bay.bottom + PANE_GAP_PX + height <= high
    const top = fitsBelow ? bay.bottom + PANE_GAP_PX : Math.max(0, bay.top - PANE_GAP_PX - height)
    const left = Math.max(0, Math.min(bay.left, wide - width))
    pane.style.insetBlockStart = `${top + scrollY}px`
    pane.style.insetInlineStart = `${left + scrollX}px`
  }
  const floatPane = (slot, popped) => {
    const pane = slot.querySelector && slot.querySelector('[data-daemon-pane]')
    if (!pane || typeof pane.showPopover !== 'function')
      return
    const open = pane.matches(':popover-open')
    if (popped && !open)
      pane.showPopover()
    if (popped)
      placePane(slot, pane)
    else if (open)
      pane.hidePopover()
  }
  const showDaemon = () => {
    document.querySelectorAll('[data-daemon-slot]').forEach((slot) => {
      const popped = slot.dataset.daemonSlot === daemon.popped
      if (popped)
        slot.setAttribute('data-pop', '')
      else
        slot.removeAttribute('data-pop')
      floatPane(slot, popped)
    })
  }
  const popDaemon = (slot, by) => {
    daemon.popped = slot ? slot.dataset.daemonSlot : null
    daemon.by = slot ? by : null
    showDaemon()
  }
  const followDaemon = () => {
    if (daemon.popped !== null)
      showDaemon()
  }
  document.addEventListener('scroll', followDaemon, true)
  addEventListener('resize', followDaemon)
  document.addEventListener('mouseover', (event) => {
    const slot = daemonSlotOf(event.target)
    if (slot)
      popDaemon(slot, 'hover')
    else if (daemon.by === 'hover')
      popDaemon(null)
  })
  document.addEventListener('focusin', (event) => {
    const slot = daemonSlotOf(event.target)
    if (slot)
      popDaemon(slot, 'focus')
  })
  document.addEventListener('focusout', (event) => {
    const slot = daemonSlotOf(event.target)
    if (slot && slot.dataset.daemonSlot === daemon.popped && daemonSlotOf(event.relatedTarget) !== slot)
      popDaemon(null)
  })
  document.addEventListener('pointerdown', (event) => {
    const slot = daemonSlotOf(event.target)
    daemon.touch = event.pointerType === 'touch'
    daemon.wasOpen = Boolean(slot) && slot.dataset.daemonSlot === daemon.popped
  })
  const tapDaemon = (event) => {
    const slot = daemonSlotOf(event.target)
    if (!slot) {
      if (daemon.by === 'tap')
        popDaemon(null)
      return false
    }
    popDaemon(daemon.touch && daemon.wasOpen ? null : slot, 'tap')
    return true
  }
  const stampFolds = () => {
    document.querySelectorAll('[data-task]').forEach((group) => {
      const task = group.dataset && group.dataset.task
      if (!task)
        return
      const button = group.querySelector && group.querySelector('[data-fold]')
      if (view.folds[task])
        group.removeAttribute('data-collapsed')
      else
        group.setAttribute('data-collapsed', '')
      if (button)
        button.setAttribute('aria-expanded', view.folds[task] ? 'true' : 'false')
    })
    document.querySelectorAll('details[data-tree]').forEach((node) => {
      if (Object.hasOwn(view.trees, node.dataset.tree))
        node.open = view.trees[node.dataset.tree]
    })
  }
  document.addEventListener('toggle', ({ target }) => {
    if (!target.dataset || !target.dataset.tree || view.trees[target.dataset.tree] === target.open)
      return
    view.trees[target.dataset.tree] = target.open
    save()
  }, true)
  const toggleFold = (task) => {
    if (view.folds[task])
      delete view.folds[task]
    else
      view.folds[task] = true
    stampFolds()
    save()
  }
  const countLoad = () => {
    const counter = document.querySelector && document.querySelector('[data-count]')
    const target = counter ? Number(counter.dataset.count) : Number.NaN
    if (!(target >= 0) || !frame)
      return
    const from = shownLoad
    const started = Date.now()
    const step = () => {
      const share = Math.min(1, (Date.now() - started) / COUNT_MS)
      counter.textContent = (from + (target - from) * (1 - (1 - share) ** 3)).toFixed(1)
      if (share < 1)
        frame(step)
    }
    shownLoad = target
    frame(step)
  }
  const countdown = () => {
    const shown = document.getElementById(names.refreshIn)
    const text = due === null ? shown?.textContent : `${Math.max(0, Math.ceil((due - Date.now()) / 1000))}s`
    if (shown && shown.textContent !== text)
      shown.textContent = text
    frame(countdown)
  }
  const stampAgents = () => {
    const shown = {}
    document.querySelectorAll('[data-agents]').forEach((line) => {
      shown[line.dataset.agents] = true
      line.setAttribute('aria-expanded', view.agents[line.dataset.agents] ? 'true' : 'false')
    })
    Object.keys(view.agents).forEach((session) => {
      if (!shown[session])
        delete view.agents[session]
    })
    save()
  }
  const toggleAgents = (line) => {
    if (view.agents[line.dataset.agents])
      delete view.agents[line.dataset.agents]
    else
      view.agents[line.dataset.agents] = true
    stampAgents()
  }
  const marks = {}
  const fetchedDialogs = {}
  let wanted = null
  const show = (name, html) => {
    wanted = null
    content.innerHTML = html
    if (!dialog.open)
      dialog.showModal()
    view.open = name
    save()
  }
  const injectDialog = (name, mark) => {
    wanted = name
    window.BOARD_DIALOGS = window.BOARD_DIALOGS || {}
    load(`${names.dialogFilePrefix}${name}.js?m=${mark}`, (ok) => {
      const html = window.BOARD_DIALOGS[name]
      delete window.BOARD_DIALOGS[name]
      const got = ok && typeof html === 'string'
      if (got)
        fetchedDialogs[name] = { mark, html }
      if (wanted !== name)
        return
      wanted = null
      if (got)
        show(name, html)
      else if (!dialog.open)
        view.open = null
    })
  }
  const open = (name) => {
    const template = document.getElementById(names.dialogPrefix + name)
    const [mark, fetched] = [marks[name], fetchedDialogs[name]]
    const html = template ? template.innerHTML : fetched && fetched.mark === mark ? fetched.html : null
    if (html !== null)
      show(name, html)
    else if (typeof mark === 'string' && names.dialogFilePrefix)
      injectDialog(name, mark)
    else if (!dialog.open)
      view.open = null
  }
  const takeMarks = (next) => {
    if (next === null || typeof next !== 'object')
      return
    Object.keys(marks).filter(name => !Object.hasOwn(next, name)).forEach(name => delete marks[name])
    Object.assign(marks, next)
    if (dialog.open && view.open && typeof marks[view.open] === 'string' && fetchedDialogs[view.open] && fetchedDialogs[view.open].mark !== marks[view.open])
      open(view.open)
  }
  const activates = event => event.key === 'Enter' || event.key === ' '
  const insideInteractive = (target, block, control = target.closest('summary, a, button, input, label, [data-daemon-slot]')) => Boolean(control) && control !== block && control.closest('[data-open]') === block
  dialog.addEventListener('close', () => {
    wanted = null
    view.open = null
    save()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog)
      dialog.close()
  })
  document.addEventListener('click', (event) => {
    if (tapDaemon(event))
      return
    const fold = event.target.closest && event.target.closest('[data-fold]')
    if (fold) {
      toggleFold(fold.dataset.fold)
      return
    }
    if (event.target.closest && event.target.closest('[data-pull]')) {
      pending += 1
      update()
      return
    }
    const line = event.target.closest && event.target.closest('[data-agents]')
    if (line) {
      toggleAgents(line)
      return
    }
    if (event.target.closest && (event.target.closest('[data-agents-list]') || event.target.closest('summary')))
      return
    const hit = event.target.closest && event.target.closest('[data-open]')
    if (hit && !insideInteractive(event.target, hit))
      open(hit.dataset.open)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (daemon.popped !== null) {
        popDaemon(null)
        return
      }
      if (dialog.open)
        dialog.close()
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey)
      return
    const agents = event.target.closest && event.target.closest('[data-agents]')
    if (agents && activates(event)) {
      event.preventDefault()
      toggleAgents(agents)
      return
    }
    const hit = event.target.closest && event.target.closest('[data-open]')
    if (hit && hit.tagName !== 'BUTTON' && activates(event)) {
      event.preventDefault()
      open(hit.dataset.open)
      return
    }
    if (event.key === 'h' || event.key === 'H')
      open(names.handoffDialog)
    if (event.key === 'd' || event.key === 'D')
      open(names.decisionsDialog)
  })
  addEventListener('hashchange', () => {
    view.filter = location.hash
    showFilter(view.filter)
    save()
  })
  if (scroller) {
    scroller.addEventListener('scroll', () => {
      view.scroll = scroller.scrollTop
      save()
    })
  }
  let restored = false
  const restore = () => {
    restored = true
    if (location.hash)
      view.filter = location.hash
    else if (view.filter && document.getElementById(view.filter.slice(1)))
      location.hash = view.filter
    showFilter(view.filter)
    if (scroller)
      scroller.scrollTop = view.scroll
    if (view.open)
      open(view.open)
    stampAgents()
  }
  const shell = written === ''
  if (!shell)
    restore()
  const stale = () => {
    const live = document.getElementById(names.busLive)
    if (live) {
      live.setAttribute('data-stale', '')
      live.textContent = names.offlineReading
    }
    const pulse = document.getElementById(names.pulse)
    if (pulse)
      pulse.setAttribute('data-stale', '')
  }
  const readable = board => board !== null && typeof board === 'object' && typeof board.written === 'string' && board.slots !== null && typeof board.slots === 'object' && Array.isArray(board.filters)
  const slotReadings = () => {
    const used = {}
    document.querySelectorAll('[data-slot-queue]').forEach((row) => {
      used[row.dataset.slotQueue] = Number(row.dataset.used)
    })
    return used
  }
  const replay = (node, name) => {
    if (typeof node.classList.remove === 'function') {
      node.classList.remove(name)
      void node.offsetWidth
    }
    node.classList.add(name)
  }
  const KEYS = ['id', 'data-svc', 'data-card', 'data-agents', 'data-task', 'data-lane', 'data-slot-queue', 'data-family', 'data-event', 'data-node', 'data-cell', 'data-open']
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
  const markSlots = (before) => {
    document.querySelectorAll('[data-slot-queue]').forEach((row) => {
      const was = before[row.dataset.slotQueue]
      const now = Number(row.dataset.used)
      if (!(was >= 0) || !(now >= 0) || was === now || !row.querySelectorAll)
        return
      row.querySelectorAll('[data-seg]').forEach((segment, index) => {
        if (index >= was && index < now)
          replay(segment, 'seg-in')
        if (index >= now && index < was)
          replay(segment, 'seg-out')
      })
    })
  }
  const MOTION_MS = 700
  const first = selector => (document.querySelector ? document.querySelector(selector) : null)
  const flowMinute = () => {
    const strip = first('[data-flow-minute]')
    return strip ? Number(strip.dataset.flowMinute) : Number.NaN
  }
  const shiftFlow = (was) => {
    const strip = first('[data-flow-minute]')
    const shift = strip ? Number(strip.dataset.flowMinute) - was : Number.NaN
    if (!(shift > 0) || !strip.querySelectorAll)
      return
    const bars = strip.querySelectorAll('[data-flow-bar]')
    strip.style.setProperty('--_shift', String(Math.min(shift, bars.length)))
    replay(strip, 'flow-shift')
    const newest = bars[bars.length - 1]
    if (newest)
      replay(newest, 'flow-new')
  }
  const familyReadings = () => {
    const ranks = {}
    document.querySelectorAll('[data-family]').forEach((row) => {
      ranks[row.dataset.family] = { rank: Number(row.dataset.rank), share: Number(row.dataset.share), html: row.innerHTML }
    })
    return ranks
  }
  const fadeOut = (was) => {
    const list = first('[data-families]')
    if (!list || !list.appendChild)
      return
    const ghost = document.createElement('li')
    ghost.className = 'rank-out'
    ghost.setAttribute('aria-hidden', 'true')
    ghost.style.setProperty('--_rank', String(was.rank))
    ghost.style.setProperty('--_share', `${was.share}%`)
    ghost.innerHTML = was.html
    list.appendChild(ghost)
    setTimeout(() => ghost.remove(), MOTION_MS)
  }
  const moveFamilies = (before) => {
    const seen = {}
    document.querySelectorAll('[data-family]').forEach((row) => {
      const family = row.dataset.family
      const was = before[family]
      seen[family] = true
      if (!was) {
        replay(row, 'rank-in')
        return
      }
      if (Number(row.dataset.share) > was.share)
        replay(row, 'share-up')
    })
    Object.keys(before).forEach((family) => {
      if (!seen[family])
        fadeOut(before[family])
    })
  }
  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const leaving = new WeakSet()
  let servicesShown = !shell
  const serviceCards = () => {
    const cards = new Map()
    document.querySelectorAll('[data-svc]').forEach((card) => {
      if (card.dataset && card.dataset.svc && !leaving.has(card))
        cards.set(card.dataset.svc, { card, parent: card.parentNode, at: card.parentNode ? Array.from(card.parentNode.childNodes).indexOf(card) : -1 })
    })
    return cards
  }
  const once = (node, name, done) => {
    if (typeof node.addEventListener !== 'function')
      return
    const listener = (event) => {
      if (event.target !== node)
        return
      node.removeEventListener(name, listener)
      done()
    }
    node.addEventListener(name, listener)
  }
  const easeHeight = (change) => {
    const wrap = first('[data-svc-wrap]')
    const measurable = wrap !== null && typeof wrap.getBoundingClientRect === 'function' && Boolean(wrap.style) && !reducedMotion()
    const from = measurable ? wrap.getBoundingClientRect().height : 0
    change()
    if (!measurable || first('[data-svc-wrap]') !== wrap)
      return
    wrap.style.height = ''
    const to = wrap.getBoundingClientRect().height
    if (from === to)
      return
    wrap.style.height = `${from}px`
    void wrap.offsetWidth
    wrap.style.height = `${to}px`
    once(wrap, 'transitionend', () => {
      wrap.style.height = ''
    })
  }
  const enter = (card) => {
    card.classList.add('enter')
    once(card, 'animationend', () => card.classList.remove('enter'))
  }
  const leave = ({ card, parent, at }) => {
    if (!parent || !parent.childNodes || !parent.parentNode)
      return
    leaving.add(card)
    parent.insertBefore(card, parent.childNodes[at] || null)
    card.classList.add('leave')
    once(card, 'animationend', () => easeHeight(() => card.remove()))
  }
  const moveServices = (change) => {
    const before = serviceCards()
    const animate = servicesShown && !reducedMotion()
    servicesShown = true
    easeHeight(() => {
      change()
      if (!animate)
        return
      const now = serviceCards()
      now.forEach(({ card }, key) => {
        if (!before.has(key))
          enter(card)
      })
      before.forEach((was, key) => {
        if (!now.has(key))
          leave(was)
      })
    })
  }
  const apply = (board) => {
    const before = slotReadings()
    const minute = flowMinute()
    const families = familyReadings()
    document.title = names.titlePrefix + board.written
    moveServices(() => Object.keys(board.slots).forEach((name) => {
      const slot = document.getElementById(names.slotPrefix + name)
      if (slot && typeof board.slots[name] === 'string')
        patch(slot, board.slots[name])
    }))
    markSlots(before)
    shiftFlow(minute)
    moveFamilies(families)
    const backlog = document.getElementById(names.backlog)
    board.filters.forEach((id) => {
      if (!backlog || typeof id !== 'string' || document.getElementById(id))
        return
      const target = document.createElement('span')
      target.className = 'filter-target'
      target.id = id
      backlog.prepend(target)
    })
    if (Array.isArray(board.filters))
      boardFilters = board.filters
    const icon = names.icon && document.getElementById(names.icon.id)
    if (icon && Array.isArray(board.alarms))
      icon.setAttribute('href', board.alarms.length > 0 ? names.icon.alarm : names.icon.calm)
    stampAgents()
    stampFolds()
    stampWaits()
    showDaemon()
    countLoad()
    if (restored)
      showFilter(view.filter)
    else
      restore()
  }
  let liveReading = null
  const markOld = () => {
    const live = document.getElementById(names.busLive)
    const old = period > 0 && Date.now() - Date.parse(written) > names.staleTicks * period
    if (!live)
      return
    if (!old) {
      if (liveReading !== null && live.textContent === names.staleReading) {
        live.removeAttribute('data-stale')
        live.textContent = liveReading
      }
      liveReading = null
      return
    }
    if (live.textContent !== names.staleReading)
      liveReading = live.hasAttribute && live.hasAttribute('data-stale') ? null : live.textContent
    live.setAttribute('data-stale', '')
    live.textContent = names.staleReading
  }
  const receive = (board) => {
    if (!readable(board)) {
      stale()
      return
    }
    if (typeof board.tickMs === 'number' && board.tickMs > 0)
      period = board.tickMs
    if (board.written !== written) {
      written = board.written
      apply(board)
    }
    markOld()
  }
  markOld()
  let held = null
  let idle = false
  const hidden = () => document.visibilityState === 'hidden'
  function load(src, done) {
    const script = document.createElement('script')
    script.onload = () => {
      script.remove()
      done(true)
    }
    script.onerror = () => {
      script.remove()
      done(false)
    }
    script.src = src
    document.head.appendChild(script)
  }
  const applyChanges = (stamp, got, gone) => {
    const slots = {}
    Object.keys(got).forEach((name) => {
      if (typeof got[name].html !== 'string')
        return
      held[name] = got[name].hash
      slots[name] = got[name].html
    })
    gone.forEach((name) => {
      delete held[name]
    })
    apply({ written: stamp.written, slots, filters: stamp.filters, alarms: stamp.alarms })
  }
  const readableStamp = stamp => stamp !== null && typeof stamp === 'object' && typeof stamp.written === 'string' && stamp.hashes !== null && typeof stamp.hashes === 'object' && Array.isArray(stamp.filters)
  const fetchChanges = (settled) => {
    window.BOARD_STAMP = undefined
    load(`${names.stampFile}?t=${Date.now()}`, (ok) => {
      const stamp = window.BOARD_STAMP
      if (!ok || !readableStamp(stamp)) {
        held = null
        stale()
        settled()
        return
      }
      if (typeof stamp.tickMs === 'number' && stamp.tickMs > 0)
        period = stamp.tickMs
      written = stamp.written
      takeMarks(stamp.dialogs)
      const changed = Object.keys(stamp.hashes).filter(name => held[name] !== stamp.hashes[name])
      const gone = Object.keys(held).filter(name => !Object.hasOwn(stamp.hashes, name))
      const got = {}
      let left = changed.length
      const finish = () => {
        if (changed.length > 0 || gone.length > 0)
          applyChanges(stamp, got, gone)
        markOld()
        settled()
      }
      window.BOARD_SECTION = (name, hash, html) => {
        got[name] = { hash, html }
      }
      if (left === 0)
        finish()
      changed.forEach(name => load(`${names.sectionPrefix}${name}.js?h=${stamp.hashes[name]}`, () => {
        left -= 1
        if (left === 0)
          finish()
      }))
    })
  }
  const fetchWhole = (settled) => {
    window.BOARD = undefined
    load(`${names.dataFile}?t=${Date.now()}`, (ok) => {
      const board = window.BOARD
      if (ok && readable(board)) {
        held = board.hashes !== null && typeof board.hashes === 'object' ? Object.fromEntries(Object.entries(board.hashes).filter(([name]) => typeof board.slots[name] === 'string')) : null
        takeMarks(board.dialogs)
      }
      if (ok)
        receive(board)
      else
        stale()
      if (ok && held !== null && names.stampFile && Object.keys(board.hashes).some(name => !Object.hasOwn(held, name)))
        fetchChanges(settled)
      else
        settled()
    })
  }
  function update() {
    if (loading)
      return
    if (hidden()) {
      idle = true
      due = null
      return
    }
    loading = true
    const settled = () => {
      loading = false
      schedule()
    }
    if (held !== null && names.stampFile)
      fetchChanges(settled)
    else
      fetchWhole(settled)
  }
  const resume = () => {
    if (!idle || hidden())
      return
    idle = false
    pending += 1
    update()
  }
  document.addEventListener('visibilitychange', resume)
  addEventListener('focus', resume)
  const delayFromWritten = () => {
    const left = Date.parse(written) + period + WRITE_SLACK_MS - Date.now()
    return left > 0 && left <= period ? left : period
  }
  function schedule() {
    if (!(period > 0))
      return
    const delay = delayFromWritten()
    pending += 1
    const mine = pending
    due = Date.now() + delay
    setTimeout(() => {
      if (mine === pending)
        update()
    }, delay)
  }
  stampFolds()
  stampWaits()
  countLoad()
  if (shell)
    update()
  else
    schedule()
  if (frame)
    frame(countdown)
  const round = names.round
  const channels = hex => [1, 3, 5].map(from => Number.parseInt(hex.slice(from, from + 2), 16))
  const mixed = (from, to, share) => {
    const end = channels(to)
    return `#${channels(from).map((channel, index) => Math.round(channel + (end[index] - channel) * share).toString(16).padStart(2, '0')).join('')}`
  }
  const colourOf = (share) => {
    if (share >= 1)
      return round.over
    const bounded = Math.max(0, share)
    return bounded < round.warnShare ? mixed(round.calm, round.warn, bounded / round.warnShare) : mixed(round.warn, round.over, (bounded - round.warnShare) / (1 - round.warnShare))
  }
  const pad = value => String(value).padStart(2, '0')
  const clockOf = (ms) => {
    const whole = Math.max(0, Math.floor(ms))
    return `${pad(Math.floor(whole / 60000))}:${pad(Math.floor(whole % 60000 / 1000))}.${pad(Math.floor(whole % 1000 / 10))}`
  }
  const tickRound = (node, now) => {
    const elapsed = Math.max(0, now - Date.parse(node.dataset.roundStart))
    const expected = Number(node.dataset.roundExpectedMs)
    const clock = node.querySelector('.round-clock')
    const label = node.querySelector('.round-label')
    if (!(expected > 0)) {
      if (clock)
        clock.textContent = clockOf(elapsed)
      return
    }
    const share = elapsed / expected
    const over = share >= 1
    node.setAttribute('data-phase', over ? 'over' : share >= round.warnShare ? 'warn' : 'calm')
    node.style.setProperty('--_round', colourOf(share))
    node.style.setProperty('--_left', `${Math.round(Math.max(0, 1 - share) * 100)}%`)
    if (clock)
      clock.textContent = over ? `+${clockOf(elapsed - expected)}` : clockOf(expected - elapsed)
    if (label)
      label.textContent = over ? round.overTime : round.remaining
  }
  const ticks = () => {
    const now = Date.now()
    document.querySelectorAll('[data-round-start]').forEach((node) => {
      if (node.dataset && node.dataset.roundStart && node.style && node.querySelector)
        tickRound(node, now)
    })
    requestAnimationFrame(ticks)
  }
  if (typeof requestAnimationFrame === 'function')
    requestAnimationFrame(ticks)
})()
