import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatchShortcut, type Shortcut } from './useShortcuts'

afterEach(() => {
  document.body.innerHTML = ''
})

const make = (over: Partial<Shortcut> = {}) => {
  const handler = vi.fn()
  const s: Shortcut = { id: 'next', key: 'n', description: 'Next turn', handler, ...over }
  return { s, handler }
}

function press(
  key: string,
  init: KeyboardEventInit = {},
  target: Element | Document = document.body,
) {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  Object.defineProperty(e, 'target', { value: target })
  return e
}

describe('keyboard shortcut conventions', () => {
  it('fires on a plain key and prevents default only when handled', () => {
    const { s, handler } = make()
    const e = press('N')
    expect(dispatchShortcut([s], e)).toBe(s)
    expect(handler).toHaveBeenCalledOnce()
    expect(e.defaultPrevented).toBe(true)
    const other = press('x')
    expect(dispatchShortcut([s], other)).toBeNull()
    expect(other.defaultPrevented).toBe(false)
  })

  it.each(['input', 'textarea', 'select'])('is ignored while typing in a <%s>', (tag) => {
    const el = document.createElement(tag)
    document.body.append(el)
    const { s, handler } = make()
    expect(dispatchShortcut([s], press('n', {}, el))).toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })

  it('is ignored in contenteditable and role=textbox regions', () => {
    const div = document.createElement('div')
    div.setAttribute('contenteditable', 'true')
    const box = document.createElement('div')
    box.setAttribute('role', 'textbox')
    document.body.append(div, box)
    const { s, handler } = make()
    expect(dispatchShortcut([s], press('n', {}, div))).toBeNull()
    expect(dispatchShortcut([s], press('n', {}, box))).toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })

  it('can opt in to firing inside inputs', () => {
    const input = document.createElement('input')
    document.body.append(input)
    const { s, handler } = make({ allowInInput: true })
    expect(dispatchShortcut([s], press('n', {}, input))).toBe(s)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('does not fire behind an open modal dialog', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'open')
    document.body.append(dialog)
    const { s, handler } = make()
    expect(dispatchShortcut([s], press('n'))).toBeNull()
    expect(handler).not.toHaveBeenCalled()
    const { s: allowed, handler: h2 } = make({ allowInModal: true, id: 'esc' })
    expect(dispatchShortcut([allowed], press('n'))).toBe(allowed)
    expect(h2).toHaveBeenCalledOnce()
  })

  it('ignores key auto-repeat so holding a key never double-fires', () => {
    const { s, handler } = make()
    expect(dispatchShortcut([s], press('n', { repeat: true }))).toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })

  it('respects modifiers and the enabled guard', () => {
    const { s, handler } = make({ ctrl: true })
    expect(dispatchShortcut([s], press('n'))).toBeNull()
    expect(dispatchShortcut([s], press('n', { ctrlKey: true }))).toBe(s)
    expect(handler).toHaveBeenCalledOnce()
    const { s: off, handler: h2 } = make({ enabled: () => false, id: 'off' })
    expect(dispatchShortcut([off], press('n'))).toBeNull()
    expect(h2).not.toHaveBeenCalled()
  })

  it('does not act on events already handled elsewhere', () => {
    const { s, handler } = make()
    const e = press('n')
    e.preventDefault()
    expect(dispatchShortcut([s], e)).toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })
})
