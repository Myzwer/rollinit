import type { RouteRecordRaw } from 'vue-router'

/** Owned by the PLAYER workstream: join, lobby, live companion, recap. Scoped to one encounter. */
const placeholder = () => import('@/views/RoutePlaceholder.vue')
const publicMeta = (title: string) =>
  ({ title, owner: 'player', requires: 'none', area: 'player' }) as const
const memberMeta = (title: string) =>
  ({ title, owner: 'player', requires: 'member', area: 'player' }) as const

export const playerRoutes: RouteRecordRaw[] = [
  { path: '/join', name: 'join', component: placeholder, meta: publicMeta('Join an encounter') },
  {
    path: '/join/:code',
    name: 'join-code',
    component: placeholder,
    meta: publicMeta('Join an encounter'),
  },
  {
    path: '/play/:id/lobby',
    name: 'play-lobby',
    component: placeholder,
    meta: memberMeta('Lobby'),
  },
  { path: '/play/:id', name: 'play-live', component: placeholder, meta: memberMeta('Encounter') },
  {
    path: '/play/:id/recap',
    name: 'play-recap',
    component: placeholder,
    meta: memberMeta('Recap'),
  },
]
