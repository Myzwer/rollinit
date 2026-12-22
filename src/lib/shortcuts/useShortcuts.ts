import { onBeforeUnmount, onMounted, toValue, type MaybeRefOrGetter } from 'vue'

/**
 * Keyboard-shortcut conventions (see docs/CONTRACTS.md):
 *  - Single-key shortcuts are ignored while typing (input, textarea, select, contenteditable,
 *    role="textbox") and while any modal dialog is open, so they can never corrupt a number
 *    field or act behind a confirmation.
 *  - No shortcut (modified or not) fires while a modal is open unless it sets `allowInModal`.
 *  - Auto-repeat is ignored: holding a key never fires an action twice.
 *  - Shortcuts only ever call the same handlers as the visible buttons; they never bypass guards.
 *  - Never `preventDefault` on keys we do not handle.
 */
export interface Shortcut {
  /** Stable id (for help overlays and tests). */
  id: string
  /** `KeyboardEvent.key`, compared case-insensitively for single characters. */
  key: string
  ctrl?: boolean
  meta?: boolean
  alt?: boolean
  shift?: boolean
  description: string
  handler: (event: KeyboardEvent) => void
  /** Return false to temporarily disable (e.g. while offline). */
  enabled?: () => boolean
  allowInInput?: boolean
  allowInModal?: boolean
}

const EDITABLE =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITABLE) !== null
}

export function isModalOpen(root: Document = document): boolean {
  return root.querySelector('[role="dialog"][data-state="open"], [aria-modal="true"]') !== null
}

export function matches(s: Shortcut, e: KeyboardEvent): boolean {
  const key = s.key.length === 1 ? s.key.toLowerCase() : s.key
  const pressed = e.key.length === 1 ? e.key.toLowerCase() : e.key
  return (
    key === pressed &&
    !!s.ctrl === e.ctrlKey &&
    !!s.meta === e.metaKey &&
    !!s.alt === e.altKey &&
    // Shift is only compared when requested, because it changes `key` for symbols (e.g. "?").
    (s.shift === undefined || s.shift === e.shiftKey)
  )
}

/** Pure dispatcher (testable): returns the shortcut that handled the event, if any. */
export function dispatchShortcut(
  shortcuts: readonly Shortcut[],
  e: KeyboardEvent,
): Shortcut | null {
  if (e.defaultPrevented || e.repeat || e.isComposing) return null
  const typing = isEditableTarget(e.target)
  const modal = isModalOpen()
  for (const s of shortcuts) {
    if (!matches(s, e)) continue
    if (typing && !s.allowInInput) continue
    if (modal && !s.allowInModal) continue
    if (s.enabled && !s.enabled()) continue
    e.preventDefault()
    s.handler(e)
    return s
  }
  return null
}

export function useShortcuts(shortcuts: MaybeRefOrGetter<readonly Shortcut[]>): void {
  const onKeydown = (e: KeyboardEvent) => {
    dispatchShortcut(toValue(shortcuts), e)
  }
  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
