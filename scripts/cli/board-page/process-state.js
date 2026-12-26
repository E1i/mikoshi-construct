(() => {
  const names = window.BOARD_NAMES.process
  const served = ['http:', 'https:'].includes(location.protocol)
  let state = null
  const markRow = (row) => {
    row.querySelectorAll('[data-state]').forEach(node => node.setAttribute('data-state', state))
    row.querySelectorAll('.tagd, .pane-tag').forEach((tag) => {
      tag.textContent = names.words[state]
    })
    const none = row.closest('.miko-daemons').querySelector('.none-chip')
    if (none)
      none.hidden = state === 'loaded'
  }
  const mark = () => {
    if (state !== null)
      document.querySelectorAll(`[${names.attribute}]`).forEach(markRow)
  }
  const answered = (ok) => {
    if (!names || !served)
      return
    state = ok ? 'loaded' : 'sleep'
    mark()
  }
  window.BOARD_PROCESS = { answered, mark }
})()
