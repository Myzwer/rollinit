import { createMemoryHistory, createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { dmConsoleRoutes } from '@/features/dm-console/routes'
import { playerRoutes } from '@/features/player/routes'
import { prepRoutes } from '@/features/prep/routes'
import { useIdentityStore } from '@/lib/stores/identity'

/**
 * Route table = concatenation of per-feature route files (each workstream edits only its own).
 * The shell owns sign-in, the root redirect and the 404.
 * Guards are UX only: the server re-authorizes every request. Players have no persistent portal:
 * the root sends signed-out visitors to /sign-in (DM) and guests use /join links.
 */
export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({
    history,
    routes: [
      { path: '/', redirect: { name: 'encounters' } },
      {
        path: '/sign-in',
        name: 'sign-in',
        component: () => import('@/views/SignInView.vue'),
        meta: { title: 'Sign in', owner: 'shell', requires: 'none', area: 'public' },
      },
      ...prepRoutes,
      ...dmConsoleRoutes,
      ...playerRoutes,
      {
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: () => import('@/views/NotFoundView.vue'),
        meta: { title: 'Not found', owner: 'shell', requires: 'none', area: 'public' },
      },
    ],
  })

  router.beforeEach(async (to) => {
    if (to.meta.requires === 'none') return true
    const identity = useIdentityStore()
    if (!identity.ready) await identity.refresh()
    if (to.meta.requires === 'owner' && !identity.isOwner) {
      return { name: 'sign-in', query: { redirect: to.fullPath } }
    }
    if (to.meta.requires === 'member' && !identity.identity) {
      return { name: 'join' }
    }
    return true
  })

  router.afterEach((to) => {
    document.title = `${to.meta.title} · Rollinit`
  })
  return router
}

export { createMemoryHistory }
