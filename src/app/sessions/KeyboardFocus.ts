// A session opened from the keyboard leaves the focus in Vltra, so the next key (`j`, `e`, `3`)
// is Vltra's rather than typed into the chat. Two things would move it: Vltra's own composer
// auto-focus (`mayAutoFocus`), which asks `isHoldingFocus` first, and OpenCode, which focuses
// its composer whenever its session changes and, same-origin, pulls the focus into the frame. The
// hold puts it back. A click, `i` or the next session ends it. A session opened
// with a click, or with a `⌘` / `⌃` chord (the installed app's `⌃3`, pressed to go on typing),
// gets the caret as usual. One page, one keyboard: module state (the Next app's
// `keyboard-focus.ts`).

/** How long after a key a session it opens counts as opened from the keyboard. */
const keyWindow = 1000

/** When the last plain key came, and the last click or `⌘` / `⌃` chord (which give the caret). */
const last = { key: 0, caret: 0 }

const openedWithKeys = () => Date.now() - last.key <= keyWindow && last.key >= last.caret

let tracking = false

/**
 * Tracks the last key and click on Vltra's page (keys from the chat are replayed there too). The
 * entry module calls it once, before any key can open a session.
 */
export const trackInput = () => {
  if (tracking) return

  tracking = true
  window.addEventListener(
    'keydown',
    event => {
      if (event.metaKey || event.ctrlKey) last.caret = Date.now()
      else last.key = Date.now()
    },
    { capture: true }
  )
  window.addEventListener('pointerdown', () => (last.caret = Date.now()), { capture: true })
}

let release: (() => void) | undefined

/** Whether a hold keeps the focus out of the chat right now. */
export const isHoldingFocus = (): boolean => release !== undefined

const openDialog = ':is([role="dialog"], [role="alertdialog"]):not([data-closed])'

/** Don't raise a phone keyboard or take focus from a Vltra field or dialog on first paint. */
export const mayAutoFocus = (requested = false) => {
  if ((!requested && !window.matchMedia('(pointer: fine)').matches) || isHoldingFocus())
    return false

  const active = document.activeElement

  return (
    active?.closest('input, textarea, select, [contenteditable="true"]') == null &&
    document.querySelector(openDialog) === null
  )
}

/** A host dialog hands focus back to the iframe, leaving its body active. Restore the
 * actual Rune field (including the terminal's IME) before Rune reconciles that blur. */
export const restoreDialogFocus = (frame: HTMLIFrameElement) => {
  const doc = frame.contentDocument
  const realm = doc?.defaultView

  if (!doc || !realm) return undefined

  let pending: { field: HTMLElement; route: string } | undefined

  const remember = (event: FocusEvent) => {
    const field = event.target
    const route = doc.documentElement.dataset['route']

    if (
      route &&
      field instanceof realm.HTMLElement &&
      field.matches('input, textarea') &&
      document.querySelector(openDialog)
    ) {
      pending = { field, route }
    }
  }

  const restore = (event: FocusEvent) => {
    if (!pending || (event.target instanceof Element && event.target.closest(openDialog))) return

    const { field, route } = pending
    pending = undefined

    if (
      event.target === frame &&
      !frame.inert &&
      doc.activeElement === doc.body &&
      doc.documentElement.dataset['route'] === route
    ) {
      field.focus({ preventScroll: true })
    }
  }

  doc.addEventListener('blur', remember, true)
  document.addEventListener('focusin', restore, true)

  return () => {
    doc.removeEventListener('blur', remember, true)
    document.removeEventListener('focusin', restore, true)
  }
}

/** Ends the hold, if any (a click, `i`, the next session). */
export const releaseFocus = () => {
  release?.()
}

/**
 * When the session `frame` shows was just opened from the keyboard with the focus in Vltra (not
 * in the chat), keeps the focus there: each time the frame takes it, it goes back to where it was
 * (or to the page). Until a click, `releaseFocus` or disposal, even across a slow first paint.
 * Call it as the session changes; returns the cleanup.
 */
export const holdFocusFromKeyboard = (frame: HTMLIFrameElement): (() => void) => {
  trackInput()
  releaseFocus()

  const before = document.activeElement

  if (!openedWithKeys() || before === frame) {
    return () => undefined
  }

  const restore = () => {
    if (document.activeElement !== frame) return

    if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
      before.focus({ preventScroll: true })
    } else {
      frame.blur()
    }
  }

  // A failed navigation can replace Rune with a cross-origin browser error page.
  // Abort listeners without accessing the frame's window again.
  let controller: AbortController | undefined

  const watchFrame = () => {
    controller?.abort()

    const realm = frame.contentDocument?.defaultView

    if (!realm) return

    controller = new realm.AbortController()
    realm.addEventListener('pointerdown', stop, { capture: true, signal: controller.signal })
  }

  const onFocusIn = (event: FocusEvent) => {
    if (event.target === frame) restore()
  }

  const onBlur = () =>
    window.setTimeout(() => {
      if (release === stop) restore()
    })

  function stop() {
    if (release !== stop) return

    release = undefined
    document.removeEventListener('focusin', onFocusIn, { capture: true })
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('pointerdown', stop, { capture: true })
    frame.removeEventListener('load', watchFrame)
    controller?.abort()
  }

  release = stop
  document.addEventListener('focusin', onFocusIn, { capture: true })
  window.addEventListener('blur', onBlur)
  window.addEventListener('pointerdown', stop, { capture: true })
  frame.addEventListener('load', watchFrame)
  watchFrame()

  return stop
}
