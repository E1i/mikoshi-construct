export const POPOVER_PLACEMENT_SCRIPT = String.raw`;(() => {
  const PANE_GAP_PX = 6
  const placePane = (slot) => {
    const pane = slot.querySelector('[data-daemon-pane]')
    if (!pane || typeof pane.togglePopover !== 'function' || !pane.togglePopover(slot.hasAttribute('data-pop')))
      return
    const bay = slot.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    const below = bay.bottom + PANE_GAP_PX
    const top = below + pane.offsetHeight <= clientHeight ? below : Math.max(0, bay.top - PANE_GAP_PX - pane.offsetHeight)
    const left = Math.max(0, Math.min(bay.left, clientWidth - pane.offsetWidth))
    pane.style.insetBlockStart = top + scrollY + 'px'
    pane.style.insetInlineStart = left + scrollX + 'px'
  }
  const placeOpenPanes = () => document.querySelectorAll('[data-daemon-slot][data-pop]').forEach(placePane)
  if (window.MutationObserver)
    new MutationObserver(records => records.forEach(record => placePane(record.target))).observe(document, { subtree: true, attributeFilter: ['data-pop'] })
  document.addEventListener('scroll', placeOpenPanes, true)
  addEventListener('resize', placeOpenPanes)
})()`
