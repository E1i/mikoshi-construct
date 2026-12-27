(() => {
  window.BOARD_GAPS_VIEW = (names, expanded, { load, save, shown }) => {
    const fetched = {}
    const asked = {}
    const failed = {}
    const waiting = {}
    const seen = {}
    let marks = {}
    const templateOf = key => document.getElementById(names.templatePrefix + key)
    const recordsOf = (key) => {
      const template = templateOf(key)
      if (template)
        return template.innerHTML
      return typeof marks[key] === 'string' && fetched[key] ? fetched[key].html : ''
    }
    const fetchRecords = (key) => {
      const mark = marks[key]
      const known = Boolean(templateOf(key)) || (fetched[key] && fetched[key].mark === mark)
      if (typeof mark !== 'string' || known || asked[key] || waiting[key])
        return
      asked[key] = true
      window.BOARD_GAPS = window.BOARD_GAPS || {}
      load(`${names.filePrefix}${key}.js?m=${mark}`, (ok) => {
        const html = window.BOARD_GAPS[key]
        delete window.BOARD_GAPS[key]
        delete asked[key]
        if (ok && typeof html === 'string') {
          fetched[key] = { mark, html }
          delete failed[key]
        }
        else {
          failed[key] = true
          waiting[key] = true
        }
        show()
      })
    }
    const draw = (row) => {
      const key = row.getAttribute(names.row)
      const button = row.querySelector('[data-gaps-fold]')
      const cell = row.querySelector('[data-col="records"]')
      const open = Boolean(button) && expanded[key] === true
      if (button)
        button.setAttribute('aria-expanded', open ? 'true' : 'false')
      if (open)
        seen[key] = true
      if (seen[key])
        fetchRecords(key)
      const failure = open && failed[key] ? `<p class="gaps-failed" role="status">${names.failed}</p>` : ''
      const html = seen[key] ? recordsOf(key) + failure : ''
      if (row.drawnGaps !== html || Boolean(cell.firstChild) !== (html !== ''))
        cell.innerHTML = html
      row.drawnGaps = html
      if (open)
        cell.removeAttribute('data-folded')
      else
        cell.setAttribute('data-folded', '')
    }
    function show() {
      const table = names ? document.getElementById(names.table) : null
      const rows = table && table.querySelectorAll ? Array.from(table.querySelectorAll(`[${names.row}]`)) : []
      rows.forEach(draw)
      if (rows.length > 0)
        shown()
    }
    const take = (next) => {
      if (!next || typeof next !== 'object')
        return
      const moved = JSON.stringify(next) !== JSON.stringify(marks)
      const again = Object.keys(waiting)
      marks = next
      again.forEach(key => delete waiting[key])
      if (moved || again.length > 0)
        show()
    }
    const click = (target) => {
      const button = target.closest && target.closest('[data-gaps-fold]')
      if (!button)
        return false
      const key = button.closest(`[${names.row}]`).getAttribute(names.row)
      if (expanded[key])
        delete expanded[key]
      else
        expanded[key] = true
      delete waiting[key]
      show()
      save()
      return true
    }
    return { show, take, click }
  }
})()
