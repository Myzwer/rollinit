import type { RouteRecordRaw } from 'vue-router'

/** Owned by the PLAYER workstream: join, lobby, live companion, recap. Scoped to one encounter. */
const publicMeta = (title: string) =>
  ({ title, owner: 'player', requires: 'none', area: 'player' }) as const
const memberMeta = (title: string) =>
  ({ title, owner: 'player', requires: 'member', area: 'player' }) as const

const join = () => import('./views/JoinView.vue')

export const playerRoutes: RouteRecordRaw[] = [
  { path: '/join', name: 'join', component: join, meta: publicMeta('Join an encounter') },
  {
    path: '/join/:code',
    name: 'join-code',
    component: join,
    meta: publicMeta('Join an encounter'),
  },
  {
    path: '/play/:id/lobby',
    name: 'play-lobby',
    component: () => import('./views/PlayerLobbyView.vue'),
    meta: memberMeta('Lobby'),
  },
  {
    path: '/play/:id',
    name: 'play-live',
    component: () => import('./views/PlayerLiveView.vue'),
    meta: memberMeta('Encounter'),
  },
  {
    path: '/play/:id/recap',
    name: 'play-recap',
    component: () => import('./views/PlayerRecapView.vue'),
    meta: memberMeta('Recap'),
  },
  // Development-only harness to exercise the player screens with player-role mock fixtures.
  // Statically removed from production builds.
  ...(import.meta.env.DEV
    ? [
        {
          path: '/play-demo',
          name: 'play-demo',
          component: () => import('./dev/PlayerDemoView.vue'),
          meta: publicMeta('Player demo (development only)'),
        } satisfies RouteRecordRaw,
      ]
    : []),
]
