import type { RouteRecordRaw } from 'vue-router'

/** Owned by the DM-CONSOLE workstream: live lobby (initiative collection) and the live console. */
const placeholder = () => import('@/views/RoutePlaceholder.vue')
const meta = (title: string) =>
  ({ title, owner: 'dm-console', requires: 'owner', area: 'dm' }) as const

export const dmConsoleRoutes: RouteRecordRaw[] = [
  { path: '/live/:id/lobby', name: 'live-lobby', component: placeholder, meta: meta('Lobby') },
  { path: '/live/:id', name: 'live-console', component: placeholder, meta: meta('Live console') },
]
