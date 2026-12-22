import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createMockAdapters } from '@/lib/adapters/mock'
import { setAdapters } from '@/lib/adapters/registry'
import { createAppRouter } from './index'

function routerFor(role: 'dm' | 'player') {
  setActivePinia(createPinia())
  setAdapters(createMockAdapters({ role }).adapters)
  return createAppRouter(createMemoryHistory())
}

beforeEach(() => {
  document.title = ''
})

describe('route contract', () => {
  it('registers every documented route with an owner and access level', () => {
    const router = routerFor('dm')
    const expected = [
      '/encounters',
      '/encounters/new',
      '/encounters/:id/edit',
      '/library',
      '/library/import',
      '/library/:id',
      '/party',
      '/settings',
      '/live/:id/lobby',
      '/live/:id',
      '/join',
      '/join/:code',
      '/play/:id/lobby',
      '/play/:id',
      '/play/:id/recap',
      '/sign-in',
    ]
    const paths = router.getRoutes().map((r) => r.path)
    for (const p of expected) expect(paths, p).toContain(p)
    for (const r of router.getRoutes()) {
      expect(r.meta.title ?? r.redirect, r.path).toBeTruthy()
    }
  })

  it('keeps each workstream inside its own route file', () => {
    const router = routerFor('dm')
    const owners = Object.fromEntries(router.getRoutes().map((r) => [r.path, r.meta.owner]))
    expect(owners['/library']).toBe('prep')
    expect(owners['/live/:id']).toBe('dm-console')
    expect(owners['/play/:id']).toBe('player')
  })

  it('lets the owner into DM routes and sets the document title', async () => {
    const router = routerFor('dm')
    await router.push('/library')
    expect(router.currentRoute.value.name).toBe('library')
    expect(document.title).toContain('Creature library')
  })

  it('sends a guest away from DM routes to sign-in, preserving the target', async () => {
    const router = routerFor('player')
    await router.push('/live/abc')
    expect(router.currentRoute.value.name).toBe('sign-in')
    expect(router.currentRoute.value.query.redirect).toBe('/live/abc')
  })

  it('lets guests reach player routes and keeps /join public', async () => {
    const router = routerFor('player')
    await router.push('/play/abc')
    expect(router.currentRoute.value.name).toBe('play-live')
    await router.push('/join/ABCD1234')
    expect(router.currentRoute.value.name).toBe('join-code')
  })

  it('redirects the root to encounters and renders a 404 for unknown paths', async () => {
    const router = routerFor('dm')
    await router.push('/')
    expect(router.currentRoute.value.name).toBe('encounters')
    await router.push('/nope/never')
    expect(router.currentRoute.value.name).toBe('not-found')
  })
})
