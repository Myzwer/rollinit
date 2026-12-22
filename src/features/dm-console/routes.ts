import type { RouteRecordRaw } from 'vue-router'

/** Owned by the DM-CONSOLE workstream: live lobby (initiative collection) and the live console. */
const meta = (title: string, layout: 'default' | 'fill' = 'default') =>
  ({ title, owner: 'dm-console', requires: 'owner', area: 'dm', layout }) as const

export const dmConsoleRoutes: RouteRecordRaw[] = [
  {
    path: '/live/:id/lobby',
    name: 'live-lobby',
    component: () => import('./views/LobbyView.vue'),
    meta: meta('Lobby'),
  },
  {
    path: '/live/:id',
    name: 'live-console',
    component: () => import('./views/LiveConsoleView.vue'),
    meta: meta('Live console', 'fill'),
  },
]
