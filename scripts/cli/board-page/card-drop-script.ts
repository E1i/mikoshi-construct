import { DROP_PATH, REPO_PARAMETER } from '../../../src/commands/board/server.js'

export function cardDropScript(reasonMark: string): string {
  return `  const drops = {}
  let typing = null
  const keepTyping = (form) => {
    if (typing === null || typing.card !== form.dataset.cardDrop || typing.form === form || typing.form.isConnected)
      return
    const { selectionStart, selectionEnd } = typing.form.elements.reason
    form.elements.reason.focus()
    form.elements.reason.setSelectionRange(selectionStart, selectionEnd)
  }
  const leaveTyping = async (form) => {
    await null
    if (typing !== null && typing.form === form && form.isConnected && document.activeElement !== form.elements.reason)
      typing = null
  }
  const showDrop = (form) => {
    const kept = drops[form.dataset.cardDrop]
    if (!kept)
      return
    form.elements.reason.value = kept.reason
    form.elements.send.disabled = kept.closed
    const line = form.querySelector('[data-drop-line]')
    line.textContent = kept.line
    line.toggleAttribute('data-refused', kept.refused)
  }
  const keepDrop = (card, kept) => {
    drops[card] = { reason: '', line: '', refused: false, closed: false, ...drops[card], ...kept }
    document.querySelectorAll('[data-card-drop="' + card + '"]').forEach(showDrop)
  }
  const sendDrop = async (words) => {
    const card = words.cardDrop
    const reason = ((drops[card] && drops[card].reason) || '').trim()
    if (reason === '' || drops[card].closed)
      return
    const refused = why => keepDrop(card, { line: words.dropRefused.replace('${reasonMark}', () => why), refused: true, closed: false })
    keepDrop(card, { line: words.dropSending, refused: false, closed: true })
    const repo = new URLSearchParams(location.search).get('${REPO_PARAMETER}')
    let answered
    try {
      answered = await fetch(location.origin + '${DROP_PATH}' + (repo === null ? '' : '?' + new URLSearchParams({ ${REPO_PARAMETER}: repo })), { method: 'POST', headers: { 'authorization': 'Bearer ' + endpoint.token, 'content-type': 'application/json' }, body: JSON.stringify({ card: Number(card), reason }) })
    }
    catch {
      return keepDrop(card, { line: words.dropUnreachable, refused: true, closed: false })
    }
    const body = await answered.json().catch(() => null) || {}
    if (answered.ok && (body.drop === 'dropped' || body.drop === 'asked'))
      return keepDrop(card, { line: body.drop === 'dropped' ? words.dropDone : words.dropAsked, closed: true })
    refused(body.drop === 'absent' ? words.dropAbsent : body.reason || body.refused || String(answered.status))
  }
  const offerDrops = () => {
    document.querySelectorAll('[data-card-drop]:not([data-drop-offered])').forEach((form) => {
      form.setAttribute('data-drop-offered', '')
      form.hidden = false
      form.addEventListener('keydown', event => event.key !== 'Escape' && event.stopPropagation())
      form.addEventListener('focusin', (event) => {
        if (event.target === form.elements.reason)
          typing = { card: form.dataset.cardDrop, form }
      })
      form.addEventListener('focusout', () => leaveTyping(form))
      form.addEventListener('input', () => {
        const kept = drops[form.dataset.cardDrop]
        drops[form.dataset.cardDrop] = { line: '', refused: false, closed: false, ...kept, reason: form.elements.reason.value }
      })
      form.addEventListener('submit', (event) => {
        event.preventDefault()
        sendDrop(form.dataset)
      })
      showDrop(form)
      keepTyping(form)
    })
  }`
}
