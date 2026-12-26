(() => {
  const DIRECTIONS = { up: 'ascending', down: 'descending' }
  const toggle = (node, name, on) => {
    if (on)
      node.setAttribute(name, '')
    else
      node.removeAttribute(name)
  }
  const cellOf = (row, column) => Array.from(row.children).find(cell => cell.getAttribute('data-col') === column)
  const valueOf = (row, column) => {
    const cell = cellOf(row, column)
    return cell ? (cell.getAttribute('data-value') ?? cell.textContent).trim() : ''
  }
  const faceOf = (row, column) => {
    const cell = cellOf(row, column)
    return cell ? `${cell.getAttribute('title') ?? ''}\n${cell.textContent}` : ''
  }
  const rankOf = (value, by, blank) => {
    if (value === '' || blank.includes(value))
      return null
    if (by === 'number') {
      const number = Number.parseFloat(value.replace(/^[^\d-]+/, ''))
      return Number.isNaN(number) ? null : number
    }
    if (Array.isArray(by))
      return by.includes(value) ? by.indexOf(value) : null
    return value
  }
  const compared = (left, right) => typeof left === 'string' ? left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }) : left - right
  const tableView = (name, spec, states, save) => {
    const kept = states[name] !== null && typeof states[name] === 'object' ? states[name] : {}
    const state = {
      sort: typeof kept.sort === 'string' && Object.hasOwn(spec.columns, kept.sort) ? kept.sort : null,
      down: kept.down === true,
      find: typeof kept.find === 'string' ? kept.find : '',
      keep: typeof kept.keep === 'string' ? kept.keep : null,
    }
    let homes = []
    let sorted = null
    let held = null
    const tableNow = () => {
      const table = document.getElementById(spec.table)
      return table && table.querySelectorAll ? table : null
    }
    const release = () => {
      const table = tableNow()
      if (held === null && table)
        held = { active: document.activeElement, top: table.parentNode ? table.parentNode.scrollTop : 0 }
      homes.forEach(([row, home]) => home.appendChild(row))
      homes = []
      if (sorted)
        sorted.remove()
      sorted = null
    }
    const arrange = (table, rows) => {
      const { by } = spec.columns[state.sort]
      const ranked = rows.map(row => ({ row, rank: rankOf(valueOf(row, state.sort), by, spec.blank) }))
      const known = ranked.filter(({ rank }) => rank !== null).sort((left, right) => compared(left.rank, right.rank) * (state.down ? -1 : 1))
      homes = rows.map(row => [row, row.parentNode])
      sorted = document.createElement('tbody')
      sorted.setAttribute('data-sorted', '')
      table.appendChild(sorted)
      ;[...known, ...ranked.filter(({ rank }) => rank === null)].forEach(({ row }) => sorted.appendChild(row))
    }
    const chosen = () => {
      const holder = document.getElementById(spec.chips.on)
      const chip = holder ? holder.getAttribute(spec.chips.attribute) : null
      return chip !== null && Object.hasOwn(spec.chips.rows, chip) ? spec.chips.rows[chip] : null
    }
    const picker = () => {
      const selector = chosen()
      const wanted = state.find.trim().toLowerCase()
      return row => (selector === null || row.matches(selector))
        && (state.keep === null || valueOf(row, spec.keep) === state.keep)
        && (wanted === '' || spec.findIn.some(column => valueOf(row, column).toLowerCase().includes(wanted)))
    }
    const alikeIn = picked => picked.length < 2
      ? []
      : Object.keys(spec.columns).filter(column => !spec.columns[column].stay && column !== state.sort && picked.every(row => faceOf(row, column) === faceOf(picked[0], column)))
    const keptButton = () => {
      const button = document.createElement('button')
      button.setAttribute('type', 'button')
      button.setAttribute('data-keep', state.keep)
      button.setAttribute('aria-pressed', 'true')
      button.appendChild(document.createTextNode(state.keep))
      return button
    }
    const lineItem = (column, title, nodes) => {
      const item = document.createElement('span')
      item.setAttribute('data-same', column)
      if (title)
        item.setAttribute('title', title)
      item.appendChild(document.createTextNode(`${column}: `))
      nodes.forEach(node => item.appendChild(node))
      return item
    }
    const drawLine = (picked, alike) => {
      const line = document.getElementById(spec.line)
      if (!line)
        return
      const items = alike.map((column) => {
        const cell = cellOf(picked[0], column)
        return lineItem(column, cell.getAttribute('title'), Array.from(cell.childNodes).map(node => node.cloneNode(true)))
      })
      if (picked.length === 0 && state.keep !== null)
        items.push(lineItem(spec.keep, null, [keptButton()]))
      Array.from(line.childNodes).forEach(node => node.remove())
      items.forEach(item => line.appendChild(item))
      toggle(line, 'hidden', items.length === 0)
    }
    const drawHeadings = (table) => {
      table.querySelectorAll('[data-sort]').forEach((button) => {
        const heading = button.closest('[data-col]')
        if (button.getAttribute('data-sort') === state.sort)
          heading.setAttribute('aria-sort', state.down ? DIRECTIONS.down : DIRECTIONS.up)
        else
          heading.removeAttribute('aria-sort')
      })
    }
    const settle = (table) => {
      const { active, top } = held
      held = null
      if (active && active !== document.activeElement && active.isConnected)
        active.focus({ preventScroll: true })
      if (table.parentNode && table.parentNode.scrollTop !== top)
        table.parentNode.scrollTop = top
    }
    const show = () => {
      const table = tableNow()
      if (!table)
        return
      release()
      const field = document.getElementById(spec.find)
      if (field && field.value !== state.find)
        field.value = state.find
      const rows = Array.from(table.querySelectorAll(`[${spec.row}]`))
      const picked = rows.filter(picker())
      const shown = new Set(picked)
      const narrowed = state.keep !== null || state.find.trim() !== ''
      const groups = [...new Set(rows.map(row => row.parentNode))]
      groups.forEach(group => toggle(group, 'hidden', state.sort !== null || (narrowed && !Array.from(group.children).some(row => shown.has(row)))))
      rows.forEach(row => toggle(row, 'hidden', !shown.has(row)))
      toggle(table, 'data-narrowed', narrowed)
      table.querySelectorAll('[data-keep]').forEach(button => button.setAttribute('aria-pressed', button.getAttribute('data-keep') === state.keep ? 'true' : 'false'))
      if (state.sort !== null)
        arrange(table, rows)
      const alike = alikeIn(picked)
      table.querySelectorAll('[data-col]').forEach(cell => toggle(cell, 'hidden', alike.includes(cell.getAttribute('data-col'))))
      drawHeadings(table)
      drawLine(picked, alike)
      settle(table)
    }
    const change = (next) => {
      Object.assign(state, next)
      states[name] = { ...state }
      save()
      show()
    }
    const sortBy = (column) => {
      if (state.sort !== column)
        change({ sort: column, down: false })
      else if (!state.down)
        change({ down: true })
      else
        change({ sort: null, down: false })
    }
    document.addEventListener('click', ({ target }) => {
      const heading = target.closest && target.closest('[data-sort]')
      const keep = target.closest && target.closest('[data-keep]')
      const button = heading || keep
      if (!button || ![spec.table, spec.line].some(id => document.getElementById(id)?.contains(button)))
        return
      if (heading)
        sortBy(heading.getAttribute('data-sort'))
      else
        change({ keep: keep.getAttribute('data-keep') === state.keep ? null : keep.getAttribute('data-keep') })
    })
    document.addEventListener('input', ({ target }) => {
      if (target.id === spec.find)
        change({ find: target.value })
    })
    return { release, show }
  }
  window.BOARD_TABLES = (specs, states, save) => {
    const views = Object.entries(specs || {}).map(([name, spec]) => tableView(name, spec, states, save))
    return {
      release: () => views.forEach(view => view.release()),
      show: () => views.forEach(view => view.show()),
    }
  }
})()
