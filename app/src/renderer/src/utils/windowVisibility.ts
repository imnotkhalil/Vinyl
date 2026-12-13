/**
 * Tracks whether the current Electron window is hidden, minimized, or occluded in the background.
 * Combining `document.hidden` with Electron's explicit `hide`/`minimize`/`show`/`restore` IPC
 * guarantees 0% GPU/RAF work even when Chromium keeps the page "visible" for active audio playback.
 */
type Listener = (backgrounded: boolean) => void

let ipcBackgrounded = false
let initialized = false
const listeners = new Set<Listener>()
const explicitListeners = new Set<Listener>()

function computeBackgrounded(): boolean {
  const docHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false
  return docHidden || ipcBackgrounded
}

let lastEmitted = computeBackgrounded()
let lastExplicitEmitted = false

function notifyIfChanged(): void {
  const next = computeBackgrounded()
  if (next === lastEmitted) return
  lastEmitted = next
  for (const fn of listeners) {
    try {
      fn(next)
    } catch {
      // isolate listener errors
    }
  }
}

function notifyExplicitIfChanged(): void {
  if (ipcBackgrounded === lastExplicitEmitted) return
  lastExplicitEmitted = ipcBackgrounded
  for (const fn of explicitListeners) {
    try {
      fn(ipcBackgrounded)
    } catch {
      // isolate listener errors
    }
  }
}

function ensureInitialized(): void {
  if (initialized) return
  initialized = true

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', notifyIfChanged)
  }
  if (typeof window !== 'undefined' && window.vinylAPI?.onWindowBackgroundChanged) {
    window.vinylAPI.onWindowBackgroundChanged((hidden) => {
      ipcBackgrounded = Boolean(hidden)
      notifyExplicitIfChanged()
      notifyIfChanged()
    })
  }
}

export function isWindowBackgrounded(): boolean {
  ensureInitialized()
  return computeBackgrounded()
}

/** True ONLY when explicitly minimized to taskbar or hidden to system tray (never triggered by Alt-Tab occlusion) */
export function isWindowExplicitlyHidden(): boolean {
  ensureInitialized()
  return ipcBackgrounded
}

export function subscribeWindowVisibility(listener: Listener): () => void {
  ensureInitialized()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function subscribeExplicitWindowHidden(listener: Listener): () => void {
  ensureInitialized()
  explicitListeners.add(listener)
  return () => {
    explicitListeners.delete(listener)
  }
}
